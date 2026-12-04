import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { connectionTarget, normalizeRotation, terminalPositions, type CircuitPart, type CircuitResult, type CircuitSettings, type Point } from '../utils/circuitGraph'

export type CircuitSelection = { kind: 'part' | 'wire'; id: string } | null
type Drag = {
  kind: 'part' | 'bend' | 'endpoint' | 'new-wire' | 'rotate'
  id: string
  start: Point
  origin: Point
  point: Point
  end?: 'from' | 'to'
  angle?: number
  initialRotation?: number
  pointerId: number
  allowClickConnect?: boolean
}

interface Props {
  circuit: CircuitSettings
  result: CircuitResult
  selected: CircuitSelection
  pending: string | null
  onSelect: (selection: CircuitSelection) => void
  onConnect: (terminal: string) => void
  onWireConnect: (from: string, to: string) => void
  onChange: (circuit: CircuitSettings) => void
  onMessage: (message: string) => void
}

export default function CircuitBoard({ circuit, result, selected, pending, onSelect, onConnect, onWireConnect, onChange, onMessage }: Props) {
  const svg = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  const justDragged = useRef(false)
  const preview = drag?.kind === 'part' || drag?.kind === 'rotate' ? {
    ...circuit, parts: circuit.parts.map(part => part.id === drag.id ? { ...part, ...(drag.kind === 'part' ? drag.point : { rotation: drag.angle ?? part.rotation ?? 0 }) } : part),
  } : circuit
  const positions = terminalPositions(preview)
  const draggedWire = drag?.kind === 'endpoint' ? circuit.wires.find(wire => wire.id === drag.id) : undefined
  const source = drag?.kind === 'new-wire' ? drag.id : draggedWire ? (drag!.end === 'from' ? draggedWire.to : draggedWire.from) : null
  const target = drag && source && justDragged.current ? connectionTarget(preview, drag.point, [source]) : null
  const dropPoint = target ? positions[target] : drag?.point
  const width = Math.max(900, ...preview.parts.map(part => part.x + 180), ...circuit.wires.map(wire => (wire.bend?.x ?? 0) + 120), (drag?.point.x ?? 0) + 120)
  const height = Math.max(560, ...preview.parts.map(part => part.y + 160), ...circuit.wires.map(wire => (wire.bend?.y ?? 0) + 100), (drag?.point.y ?? 0) + 100)

  function location(event: PointerEvent): Point {
    const point = svg.current!.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    return point.matrixTransform(svg.current!.getScreenCTM()!.inverse())
  }

  function start(event: PointerEvent, value: Omit<Drag, 'start' | 'point' | 'pointerId'>) {
    if (event.button !== 0) return
    event.stopPropagation()
    justDragged.current = false
    const next = { ...value, start: location(event), point: value.origin, pointerId: event.pointerId }
    dragRef.current = next
    setDrag(next)
    svg.current!.setPointerCapture(event.pointerId)
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const current = dragRef.current
    if (!current) return
    const point = location(event)
    const dx = point.x - current.start.x
    const dy = point.y - current.start.y
    if (Math.abs(dx) + Math.abs(dy) > 4) justDragged.current = true
    const next: Drag = current.kind === 'rotate' ? {
      ...current, angle: normalizeRotation((current.initialRotation ?? 0) + (
        Math.atan2(point.y - current.origin.y, point.x - current.origin.x)
        - Math.atan2(current.start.y - current.origin.y, current.start.x - current.origin.x)
      ) * 180 / Math.PI),
    } : current.kind === 'new-wire' || current.kind === 'endpoint' ? { ...current, point } : { ...current, point: {
      x: Math.max(current.kind === 'part' ? 80 : 20, current.origin.x + dx),
      y: Math.max(current.kind === 'part' ? 60 : 20, current.origin.y + dy),
    } }
    dragRef.current = next
    setDrag(next)
  }

  function finish() {
    const current = dragRef.current
    dragRef.current = null
    setDrag(null)
    if (!current) return
    if (!justDragged.current) {
      if (current.kind === 'endpoint' && current.allowClickConnect) {
        const wire = circuit.wires.find(item => item.id === current.id)
        if (wire) onConnect(wire[current.end!])
      }
      if (current.kind === 'new-wire') onConnect(current.id)
      return
    }
    if (current.kind === 'part') {
      onChange({ ...circuit, parts: circuit.parts.map(part => part.id === current.id ? { ...part, x: Math.round(current.point.x / 10) * 10, y: Math.round(current.point.y / 10) * 10 } : part) })
    } else if (current.kind === 'bend') {
      onChange({ ...circuit, wires: circuit.wires.map(wire => wire.id === current.id ? { ...wire, bend: current.point } : wire) })
    } else if (current.kind === 'rotate') {
      onChange({ ...circuit, parts: circuit.parts.map(part => part.id === current.id ? { ...part, rotation: current.angle ?? part.rotation ?? 0 } : part) })
      onMessage(`Rotated component to ${current.angle ?? 0}°.`)
    } else if (current.kind === 'new-wire') {
      const end = connectionTarget(circuit, current.point, [current.id])
      if (end) onWireConnect(current.id, end)
      else onMessage('Drop on a red terminal or on a bulb or resistor to attach the wire.')
    } else {
      const wire = circuit.wires.find(item => item.id === current.id)!
      const other = current.end === 'from' ? wire.to : wire.from
      const target = connectionTarget(circuit, current.point, [other])
      if (target && target !== other && !circuit.wires.some(item => item.id !== wire.id && ((item.from === target && item.to === other) || (item.to === target && item.from === other)))) {
        onChange({ ...circuit, wires: circuit.wires.map(item => item.id === wire.id ? { ...item, [current.end!]: target } : item) })
        onMessage('Wire reconnected.')
      } else onMessage('Drop the wire end on a terminal, bulb, or resistor. The original connection was kept.')
    }
  }

  function activate(event: KeyboardEvent, action: () => void) {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); action() }
  }

  function terminal(id: string, label: string) {
    const point = positions[id]
    return <g key={id} data-terminal={id} className="circuit-terminal" role="button" tabIndex={0} aria-label={`Connect ${label}`} aria-pressed={pending === id}
      onPointerDown={e => { onSelect(null); start(e, { kind: 'new-wire', id, origin: point }) }} onKeyDown={e => activate(e, () => onConnect(id))}>
      <circle cx={point.x} cy={point.y} r="19" fill="transparent" />
      <circle cx={point.x} cy={point.y} r={pending === id || target === id ? 9 : 6} fill={pending === id || target === id ? 'var(--hw-brand-gold)' : 'white'} stroke="var(--hw-brand-red)" strokeWidth="3" />
    </g>
  }

  function partSymbol(part: CircuitPart) {
    const label = `${part.kind[0].toUpperCase()}${part.kind.slice(1)} ${circuit.parts.filter(item => item.kind === part.kind).findIndex(item => item.id === part.id) + 1}`
    const reading = result.readings[part.id]
    const brightness = result.status === 'short' ? 0 : Math.min((reading?.power ?? 0) / 14.4, 1)
    const isSelected = selected?.kind === 'part' && selected.id === part.id
    const rotation = part.rotation ?? 0
    const radians = rotation * Math.PI / 180
    const bodyHeight = Math.max(Math.abs(Math.sin(radians)) * 52 + Math.abs(Math.cos(radians)) * 43, Math.abs(Math.sin(radians)) * 60 + 19)
    const handleY = 55 * Math.sin(radians) - 55 * Math.cos(radians)
    const labelY = -Math.max(bodyHeight, isSelected ? -handleY + 12 : 0) - 14
    const readingY = Math.max(bodyHeight, isSelected ? handleY + 12 : 0) + 25
    function rotate(angle: number) {
      onChange({ ...circuit, parts: circuit.parts.map(item => item.id === part.id ? { ...item, rotation: normalizeRotation(angle) } : item) })
    }
    return <g key={part.id} transform={`translate(${part.x} ${part.y})`}>
      <g className="circuit-part" transform={`rotate(${rotation})`} role="button" tabIndex={0} aria-label={`Select ${label}. Use arrow keys to move.`}
        onPointerDown={e => { onSelect({ kind: 'part', id: part.id }); start(e, { kind: 'part', id: part.id, origin: { x: part.x, y: part.y } }) }}
        onClick={() => onSelect({ kind: 'part', id: part.id })}
        onKeyDown={e => {
          const delta: Record<string, Point> = { ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 }, ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 } }
          if (delta[e.key]) {
            e.preventDefault()
            onChange({ ...circuit, parts: circuit.parts.map(item => item.id === part.id ? { ...item, x: Math.max(80, item.x + delta[e.key].x), y: Math.max(60, item.y + delta[e.key].y) } : item) })
          } else activate(e, () => onSelect({ kind: 'part', id: part.id }))
        }}>
        <rect x={part.kind === 'junction' ? -22 : -52} y="-43" width={part.kind === 'junction' ? 44 : 104} height="86" rx="6" fill={isSelected ? 'var(--hw-secondary-blue-20)' : 'white'} stroke={isSelected ? 'var(--hw-brand-red)' : 'var(--hw-border)'} strokeWidth="2" />
        {part.kind === 'bulb' ? <>
          <circle r="26" fill="var(--hw-brand-gold)" fillOpacity={brightness > 0 ? .15 + .85 * brightness : 0} stroke="currentColor" strokeWidth="3" />
          {brightness > 0 && <circle r="34" fill="none" stroke="var(--hw-brand-gold)" strokeWidth="5" opacity={brightness * .7} />}
          <path d="M-18 -18 L18 18 M-18 18 L18 -18 M-60 0 H-26 M26 0 H60" fill="none" stroke="currentColor" strokeWidth="3" />
        </> : part.kind === 'resistor' ? <path d="M-60 0 H-38 L-30 -14 L-18 14 L-6 -14 L6 14 L18 -14 L30 14 L38 0 H60" fill="none" stroke="currentColor" strokeWidth="3" /> : <circle r="7" fill="currentColor" />}
      </g>
      {isSelected && part.kind !== 'junction' && <g transform={`rotate(${rotation})`}>
        <path d="M36 -36 L55 -55" stroke="var(--hw-brand-red)" strokeWidth="2" pointerEvents="none" />
        <g className="circuit-rotation-handle" role="slider" tabIndex={0} aria-label={`Rotate ${label}`} aria-valuemin={0} aria-valuemax={360} aria-valuenow={rotation} aria-valuetext={`${rotation} degrees`}
          onPointerDown={e => start(e, { kind: 'rotate', id: part.id, origin: { x: part.x, y: part.y }, angle: rotation, initialRotation: rotation })}
          onKeyDown={e => {
            const angles: Record<string, number> = { ArrowLeft: rotation - 1, ArrowDown: rotation - 1, ArrowRight: rotation + 1, ArrowUp: rotation + 1, Home: 0, End: 359 }
            if (e.key in angles) { e.preventDefault(); e.stopPropagation(); rotate(angles[e.key]) }
          }}>
          <circle cx="55" cy="-55" r="18" fill="transparent" />
          <circle cx="55" cy="-55" r="10" fill="var(--hw-brand-gold)" stroke="var(--hw-brand-red)" strokeWidth="2" />
          <path d="M51 -55 A4 4 0 1 1 55 -51 M55 -55 V-51 H59" fill="none" stroke="var(--hw-brand-black)" strokeWidth="1.5" pointerEvents="none" />
        </g>
      </g>}
      <text className="circuit-part-label" y={part.kind === 'junction' ? -54 : labelY} textAnchor="middle">{label}{part.kind === 'junction' ? '' : ` · ${part.resistance} Ω`}</text>
      {reading && <text className="circuit-part-label" y={readingY} textAnchor="middle">{result.status === 'short' ? '—' : `${reading.current.toFixed(2)} A · ${reading.voltage.toFixed(2)} V`}</text>}
    </g>
  }

  return <div className="circuit-board-scroll" tabIndex={0} aria-label="Scrollable circuit workbench">
    <svg ref={svg} className="circuit-board" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-label="Interactive circuit workbench"
      onPointerMove={move} onPointerUp={finish} onPointerCancel={() => { dragRef.current = null; setDrag(null) }}
      onKeyDown={event => {
        if (event.key === 'Escape' && dragRef.current) {
          const pointerId = dragRef.current.pointerId
          if (svg.current?.hasPointerCapture(pointerId)) svg.current.releasePointerCapture(pointerId)
          dragRef.current = null
          setDrag(null)
          onMessage('Drag cancelled.')
        }
      }}>
      <defs><pattern id="builder-grid" width="20" height="20" patternUnits="userSpaceOnUse"><circle cx="10" cy="10" r="1" fill="var(--hw-border)" /></pattern></defs>
      <rect width={width} height={height} fill="url(#builder-grid)" onClick={() => onSelect(null)} />
      {circuit.wires.map(wire => {
        const from = drag?.kind === 'endpoint' && drag.id === wire.id && drag.end === 'from' ? dropPoint! : positions[wire.from]
        const to = drag?.kind === 'endpoint' && drag.id === wire.id && drag.end === 'to' ? dropPoint! : positions[wire.to]
        const bend = drag?.kind === 'bend' && drag.id === wire.id ? drag.point : wire.bend ?? { x: (from.x + to.x) / 2, y: to.y }
        const selectedWire = selected?.kind === 'wire' && selected.id === wire.id
        const d = `M${from.x} ${from.y} H${bend.x} V${bend.y} H${to.x} V${to.y}`
        return <g key={wire.id}>
          <path d={d} fill="none" stroke={selectedWire ? 'var(--hw-brand-red)' : 'var(--hw-secondary-black)'} strokeWidth={selectedWire ? 4 : 3} pointerEvents="none" />
          <path className="circuit-wire-hit" d={d} fill="none" stroke="transparent" strokeWidth="16" role="button" tabIndex={0} aria-label={`Select wire ${wire.id}`}
            onPointerDown={event => {
              onSelect({ kind: 'wire', id: wire.id })
              const point = location(event)
              const end = Math.hypot(point.x - from.x, point.y - from.y) <= Math.hypot(point.x - to.x, point.y - to.y) ? 'from' : 'to'
              start(event, { kind: 'endpoint', id: wire.id, end, origin: end === 'from' ? from : to })
            }}
            onClick={e => { e.stopPropagation(); onSelect({ kind: 'wire', id: wire.id }) }} onKeyDown={e => activate(e, () => onSelect({ kind: 'wire', id: wire.id }))} />
          {selectedWire && <>
            <rect className="circuit-wire-handle" x={bend.x - 8} y={bend.y - 8} width="16" height="16" fill="var(--hw-brand-gold)" stroke="var(--hw-brand-black)"
              onPointerDown={e => start(e, { kind: 'bend', id: wire.id, origin: bend })} />
          </>}
        </g>
      })}
      {drag?.kind === 'new-wire' && justDragged.current && dropPoint && <g pointerEvents="none">
        <path className="circuit-wire-preview" d={`M${positions[drag.id].x} ${positions[drag.id].y} L${dropPoint.x} ${dropPoint.y}`} fill="none" stroke="var(--hw-brand-red)" strokeWidth="3" strokeDasharray="7 5" />
        <circle cx={dropPoint.x} cy={dropPoint.y} r="9" fill={target ? 'var(--hw-brand-gold)' : 'white'} stroke="var(--hw-brand-red)" strokeWidth="2" />
      </g>}
      <g className="circuit-supply">
        <rect x="38" y="124" width="124" height="72" fill="white" stroke="var(--hw-border)" />
        <path d="M100 100 V136 M74 136 H126 M84 151 H116 M74 166 H126 M84 181 H116 M100 181 V220" stroke="currentColor" strokeWidth="3" />
        <text x="100" y="60" textAnchor="middle">Supply · {circuit.voltage} V</text>
        <text x="125" y="105">+</text><text x="125" y="225">−</text>
        <text x="100" y="260" textAnchor="middle">{circuit.closed ? 'Switch closed' : 'Switch open'}</text>
      </g>
      {preview.parts.map(partSymbol)}
      {terminal('supply:+', 'supply positive')}{terminal('supply:-', 'supply negative')}
      {preview.parts.flatMap(part => [terminal(`${part.id}:a`, `${part.kind} ${part.id} terminal A`), ...(part.kind === 'junction' ? [] : [terminal(`${part.id}:b`, `${part.kind} ${part.id} terminal B`)])])}
      {selected?.kind === 'wire' && (() => {
        const wire = circuit.wires.find(item => item.id === selected.id)
        if (!wire) return null
        return (['from', 'to'] as const).map(end => {
          const p = drag?.kind === 'endpoint' && drag.id === wire.id && drag.end === end ? dropPoint! : positions[wire[end]]
          return <circle key={end} className="circuit-wire-handle" cx={p.x} cy={p.y} r="11" fill="var(--hw-secondary-blue)" stroke="white" strokeWidth="2"
            onPointerDown={e => start(e, { kind: 'endpoint', id: wire.id, end, origin: p, allowClickConnect: true })} />
        })
      })()}
      {target && <circle className="circuit-snap-target" cx={positions[target].x} cy={positions[target].y} r="23" fill="none" stroke="var(--hw-brand-gold)" strokeWidth="4" pointerEvents="none" />}
      {pending && positions[pending] && <circle cx={positions[pending].x} cy={positions[pending].y} r="20" fill="none" stroke="var(--hw-brand-gold)" strokeWidth="3" pointerEvents="none" />}
    </svg>
  </div>
}
