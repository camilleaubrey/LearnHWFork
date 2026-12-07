import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { attachWire, wireTarget, connectionTarget, normalizeRotation, terminalPositions, type CircuitPart, type CircuitResult, type CircuitSettings, type Point } from '../utils/circuitGraph'

import { canvasPoint, panView, zoomView, type CircuitView } from '../utils/circuitViewport'

export type CircuitSelection = { kind: 'part' | 'wire'; id: string } | null
type Drag = {
  kind: 'pan' | 'part' | 'bend' | 'endpoint' | 'new-wire' | 'rotate'
  id: string
  start: Point
  origin: Point
  point: Point
  end?: 'from' | 'to'
  sourcePoint?: Point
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
  onViewCenterChange: (point: Point) => void
  onDelete: () => void
  onChange: (circuit: CircuitSettings) => void
  onMessage: (message: string) => void
}

export default function CircuitBoard({ circuit, result, selected, pending, onSelect, onConnect, onChange, onMessage, onViewCenterChange, onDelete }: Props) {
  const [view, setView] = useState<CircuitView>({ x: 0, y: 0, scale: 1 })
  const viewRef = useRef(view)
  const scene = useRef<SVGGElement>(null)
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
  const wireHit = drag && source && justDragged.current && !target ? wireTarget(preview, drag.point, draggedWire ? [draggedWire.id] : []) : null
  const dropPoint = target ? positions[target] : wireHit?.point ?? drag?.point

  function updateView(next: CircuitView) {
    viewRef.current = next
    setView(next)
  }

  useEffect(() => {
    const element = svg.current!
    function wheel(event: WheelEvent) {
      event.preventDefault()
      if (dragRef.current) return
      const bounds = element.getBoundingClientRect()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1
      const point = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
      updateView(event.ctrlKey || event.metaKey
        ? zoomView(viewRef.current, point, event.deltaY * unit)
        : panView(viewRef.current, event.deltaX * unit, event.deltaY * unit))
    }
    // Safari exposes trackpad pinch as gesture events rather than Ctrl+wheel.
    let gestureScale = 1
    function gestureStart(event: Event) {
      event.preventDefault()
      gestureScale = 1
    }
    function gestureChange(event: Event) {
      event.preventDefault()
      if (dragRef.current) return
      const gesture = event as Event & { scale: number; clientX: number; clientY: number }
      if (!Number.isFinite(gesture.scale) || gesture.scale <= 0) return
      const bounds = element.getBoundingClientRect()
      const point = { x: gesture.clientX - bounds.left, y: gesture.clientY - bounds.top }
      updateView(zoomView(viewRef.current, point, -Math.log(gesture.scale / gestureScale) / .01))
      gestureScale = gesture.scale
    }
    element.addEventListener('wheel', wheel, { passive: false })
    element.addEventListener('gesturestart', gestureStart, { passive: false })
    element.addEventListener('gesturechange', gestureChange, { passive: false })
    return () => {
      element.removeEventListener('wheel', wheel)
      element.removeEventListener('gesturestart', gestureStart)
      element.removeEventListener('gesturechange', gestureChange)
    }
  }, [])

  useEffect(() => {
    const element = svg.current!
    const report = () => onViewCenterChange(canvasPoint(view, { x: element.clientWidth / 2, y: element.clientHeight / 2 }))
    report()
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view, onViewCenterChange])

  function location(event: PointerEvent): Point {
    const point = svg.current!.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    return point.matrixTransform(scene.current!.getScreenCTM()!.inverse())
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
    if (current.kind === 'pan') {
      updateView({ ...viewRef.current, x: current.origin.x + event.clientX - current.start.x, y: current.origin.y + event.clientY - current.start.y })
      if (Math.hypot(event.clientX - current.start.x, event.clientY - current.start.y) > 4) justDragged.current = true
      return
    }
    const point = location(event)
    const dx = point.x - current.start.x
    const dy = point.y - current.start.y
    if (Math.hypot(dx, dy) * viewRef.current.scale > 5) justDragged.current = true
    const next: Drag = current.kind === 'rotate' ? {
      ...current, angle: normalizeRotation((current.initialRotation ?? 0) + (
        Math.atan2(point.y - current.origin.y, point.x - current.origin.x)
        - Math.atan2(current.start.y - current.origin.y, current.start.x - current.origin.x)
      ) * 180 / Math.PI),
    } : current.kind === 'new-wire' || current.kind === 'endpoint' ? { ...current, point } : { ...current, point: {
      x: current.origin.x + dx,
      y: current.origin.y + dy,
    } }
    dragRef.current = next
    setDrag(next)
  }

  function finish() {
    const current = dragRef.current
    dragRef.current = null
    setDrag(null)
    if (!current) return
    if (current.kind === 'pan') { if (!justDragged.current) onSelect(null); return }
    if (!justDragged.current) {
      if (current.kind === 'part') {
        const part = circuit.parts.find(item => item.id === current.id)
        if (part?.kind === 'switch') onChange({ ...circuit, parts: circuit.parts.map(item => item.id === part.id ? { ...item, closed: !item.closed } : item) })
      }
      if (current.kind === 'endpoint' && current.allowClickConnect) {
        const wire = circuit.wires.find(item => item.id === current.id)
        if (wire) onConnect(wire[current.end!])
      }
      if (current.kind === 'new-wire' && !current.sourcePoint) onConnect(current.id)
      return
    }
    if (current.kind === 'part') {
      onChange({ ...circuit, parts: circuit.parts.map(part => part.id === current.id ? { ...part, x: Math.round(current.point.x / 10) * 10, y: Math.round(current.point.y / 10) * 10 } : part) })
    } else if (current.kind === 'bend') {
      onChange({ ...circuit, wires: circuit.wires.map(wire => wire.id === current.id ? { ...wire, points: undefined, bend: current.point } : wire) })
    } else if (current.kind === 'rotate') {
      onChange({ ...circuit, parts: circuit.parts.map(part => part.id === current.id ? { ...part, rotation: current.angle ?? part.rotation ?? 0 } : part) })
      onMessage(`Rotated component to ${current.angle ?? 0}°.`)
    } else if (current.kind === 'new-wire') {
      onChange(attachWire(circuit, current.sourcePoint ?? current.id, current.point))
      onMessage('Wire added. Drop another wire here to create a branch.')
    } else {
      const wire = circuit.wires.find(item => item.id === current.id)!
      const other = current.end === 'from' ? wire.to : wire.from
      onChange(attachWire(circuit, other, current.point, { id: wire.id, end: current.end! }))
      onMessage('Wire reconnected.')
    }
  }

  function activate(event: KeyboardEvent, action: () => void) {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); action() }
  }

  function terminal(id: string, label: string) {
    const point = positions[id]
    const junction = preview.parts.some(part => `${part.id}:a` === id && part.kind === 'junction')
    return <g key={id} data-terminal={id} className="circuit-terminal" role="button" tabIndex={0} aria-label={`Connect ${label}`} aria-pressed={pending === id}
      onPointerDown={e => { onSelect(null); start(e, { kind: 'new-wire', id, origin: point }) }} onKeyDown={e => activate(e, () => onConnect(id))}>
      <circle cx={point.x} cy={point.y} r={junction ? 8 : 19} fill="transparent" />
      <circle cx={point.x} cy={point.y} r={pending === id || target === id ? 9 : junction ? 4 : 6} fill={pending === id || target === id ? 'var(--hw-brand-gold)' : junction ? 'var(--hw-secondary-black)' : 'white'} stroke={junction ? 'var(--hw-secondary-black)' : 'var(--hw-brand-red)'} strokeWidth="3" />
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
    function toggleSwitch() {
      onChange({ ...circuit, parts: circuit.parts.map(item => item.id === part.id ? { ...item, closed: !item.closed } : item) })
    }
    if (part.kind === 'junction') return <g key={part.id} transform={`translate(${part.x} ${part.y})`}>
      <circle r="15" fill="transparent" className="circuit-wire-handle" role="button" tabIndex={0} aria-label="Move wire junction with arrow keys"
        onPointerDown={e => { onSelect({ kind: 'part', id: part.id }); start(e, { kind: 'part', id: part.id, origin: part }) }}
        onKeyDown={e => {
          const delta: Record<string, Point> = { ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 }, ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 } }
          if (delta[e.key]) { e.preventDefault(); onChange({ ...circuit, parts: circuit.parts.map(item => item.id === part.id ? { ...item, x: item.x + delta[e.key].x, y: item.y + delta[e.key].y } : item) }) }
          else activate(e, () => onSelect({ kind: 'part', id: part.id }))
        }} />
      <circle r="14" fill="none" stroke={isSelected ? 'var(--hw-brand-red)' : 'transparent'} strokeDasharray="3 3" pointerEvents="none" />
      <circle r={isSelected ? 7 : 5} fill={isSelected ? 'var(--hw-brand-red)' : 'var(--hw-secondary-black)'} pointerEvents="none" />
    </g>
    return <g key={part.id} transform={`translate(${part.x} ${part.y})`}>
      <g className="circuit-part" transform={`rotate(${rotation})`} role="button" tabIndex={0} aria-label={part.kind === 'switch' ? `Toggle ${label}` : `Select ${label}. Use arrow keys to move.`} aria-pressed={part.kind === 'switch' ? !!part.closed : undefined}
        onPointerDown={e => { onSelect({ kind: 'part', id: part.id }); start(e, { kind: 'part', id: part.id, origin: { x: part.x, y: part.y } }) }}
        onKeyDown={e => {
          const delta: Record<string, Point> = { ArrowLeft: { x: -10, y: 0 }, ArrowRight: { x: 10, y: 0 }, ArrowUp: { x: 0, y: -10 }, ArrowDown: { x: 0, y: 10 } }
          if (delta[e.key]) {
            e.preventDefault()
            onChange({ ...circuit, parts: circuit.parts.map(item => item.id === part.id ? { ...item, x: item.x + delta[e.key].x, y: item.y + delta[e.key].y } : item) })
          } else activate(e, () => { onSelect({ kind: 'part', id: part.id }); if (part.kind === 'switch') toggleSwitch() })
        }}>
        <rect x={-52} y="-43" width={104} height="86" rx="6" fill={isSelected ? 'var(--hw-secondary-blue-20)' : 'white'} stroke={isSelected ? 'var(--hw-brand-red)' : 'var(--hw-border)'} strokeWidth="2" />
        {part.kind === 'bulb' ? <>
          <circle r="26" fill="var(--hw-brand-gold)" fillOpacity={brightness > 0 ? .15 + .85 * brightness : 0} stroke="currentColor" strokeWidth="3" />
          {brightness > 0 && <circle r="34" fill="none" stroke="var(--hw-brand-gold)" strokeWidth="5" opacity={brightness * .7} />}
          <path d="M-18 -18 L18 18 M-18 18 L18 -18 M-60 0 H-26 M26 0 H60" fill="none" stroke="currentColor" strokeWidth="3" />
        </> : part.kind === 'resistor' ? <path d="M-60 0 H-38 L-30 -14 L-18 14 L-6 -14 L6 14 L18 -14 L30 14 L38 0 H60" fill="none" stroke="currentColor" strokeWidth="3" /> : <g fill="none" stroke="currentColor" strokeWidth="3"><path d={`M-60 0 H-30 M30 0 H60 M-30 0 L30 ${part.closed ? 0 : -27}`} /><circle cx="-30" r="4" fill="white" /><circle cx="30" r="4" fill="white" /></g>}
      </g>
      {isSelected && <g transform={`rotate(${rotation})`}>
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
      <text className="circuit-part-label" y={labelY} textAnchor="middle">{label}{part.kind === 'switch' ? ` · ${part.closed ? 'closed' : 'open'}` : ` · ${part.resistance} Ω`}</text>
      {part.kind === 'switch' && <g transform={`translate(0 ${readingY - 5})`} role="button" tabIndex={0}
        aria-label={`${part.closed ? 'Open' : 'Close'} ${label}`} aria-pressed={!!part.closed} className="circuit-switch-toggle"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); toggleSwitch() }}
        onKeyDown={event => { event.stopPropagation(); activate(event, toggleSwitch) }}>
        <title>{part.closed ? 'Open switch' : 'Close switch'}</title>
        <rect x="-42" y="-17" width="84" height="34" rx="17" fill={part.closed ? 'var(--hw-secondary-blue-20)' : 'white'} stroke="var(--hw-brand-red)" strokeWidth="2" />
        <text textAnchor="middle" dominantBaseline="central" fill="var(--hw-brand-red)" pointerEvents="none">{part.closed ? 'Open' : 'Close'}</text>
      </g>}
      {reading && <text className="circuit-part-label" y={readingY} textAnchor="middle">{result.status === 'short' ? '—' : `${reading.current.toFixed(2)} A · ${reading.voltage.toFixed(2)} V`}</text>}
    </g>
  }

  return <div className="circuit-board-viewport">
    <svg ref={svg} className="circuit-board" width="100%" height="600" tabIndex={0} aria-label="Infinite circuit workbench. Pinch to zoom, two-finger scroll or drag empty space to pan."
      onPointerMove={move} onPointerUp={finish} onPointerCancel={() => { dragRef.current = null; setDrag(null) }}
      onKeyDown={event => {
        if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); onDelete() }
        if (event.key === 'Escape' && dragRef.current) {
          const pointerId = dragRef.current.pointerId
          if (svg.current?.hasPointerCapture(pointerId)) svg.current.releasePointerCapture(pointerId)
          dragRef.current = null
          setDrag(null)
          onMessage('Drag cancelled.')
        }
      }}>
      <defs><pattern id="builder-grid" width="20" height="20" patternUnits="userSpaceOnUse" patternTransform={`translate(${view.x} ${view.y}) scale(${view.scale})`}><circle cx="10" cy="10" r="1" fill="var(--hw-border)" /></pattern></defs>
      <rect width="100%" height="100%" fill="url(#builder-grid)" className="circuit-pan-surface"
        onPointerDown={event => {
          if (event.button !== 0) return
          justDragged.current = false
          const next: Drag = { kind: 'pan', id: '', start: { x: event.clientX, y: event.clientY }, origin: { x: view.x, y: view.y }, point: { x: 0, y: 0 }, pointerId: event.pointerId }
          dragRef.current = next
          setDrag(next)
          svg.current!.setPointerCapture(event.pointerId)
        }} onClick={() => { if (!justDragged.current) onSelect(null) }} />
      <g ref={scene} transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
      {circuit.wires.map(wire => {
        const from = drag?.kind === 'endpoint' && drag.id === wire.id && drag.end === 'from' ? dropPoint! : positions[wire.from]
        const to = drag?.kind === 'endpoint' && drag.id === wire.id && drag.end === 'to' ? dropPoint! : positions[wire.to]
        const bend = drag?.kind === 'bend' && drag.id === wire.id ? drag.point : wire.bend ?? { x: (from.x + to.x) / 2, y: to.y }
        const selectedWire = selected?.kind === 'wire' && selected.id === wire.id
        const path = wire.points && !(drag?.kind === 'bend' && drag.id === wire.id) ? [from, ...wire.points, to] : [from, { x: bend.x, y: from.y }, bend, { x: to.x, y: bend.y }, to]
        const d = path.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ')
        return <g key={wire.id}>
          <path d={d} fill="none" stroke={selectedWire ? 'var(--hw-brand-red)' : 'var(--hw-secondary-black)'} strokeWidth={selectedWire ? 4 : 3} pointerEvents="none" />
          <path className="circuit-wire-hit" d={d} fill="none" stroke="transparent" strokeWidth="16" role="button" tabIndex={0} aria-label={`Select wire ${wire.id}`}
            onPointerDown={event => {
              onSelect({ kind: 'wire', id: wire.id })
              const point = location(event)
              if (pending) {
                const next = attachWire(circuit, pending, point)
                onChange(next)
                onMessage('Branch connected.')
              } else start(event, { kind: 'new-wire', id: wire.from, sourcePoint: point, origin: point })
            }}
            onClick={e => { e.stopPropagation(); onSelect({ kind: 'wire', id: wire.id }) }} onKeyDown={e => activate(e, () => onSelect({ kind: 'wire', id: wire.id }))} />
          {selectedWire && <>
            <rect className="circuit-wire-handle" x={bend.x - 8} y={bend.y - 8} width="16" height="16" fill="var(--hw-brand-gold)" stroke="var(--hw-brand-black)"
              onPointerDown={e => start(e, { kind: 'bend', id: wire.id, origin: bend })} />
          </>}
        </g>
      })}
      {drag?.kind === 'new-wire' && justDragged.current && dropPoint && <g pointerEvents="none">
        <path className="circuit-wire-preview" d={`M${drag.origin.x} ${drag.origin.y} L${dropPoint.x} ${dropPoint.y}`} fill="none" stroke="var(--hw-brand-red)" strokeWidth="3" strokeDasharray="7 5" />
        <circle cx={dropPoint.x} cy={dropPoint.y} r="9" fill={target ? 'var(--hw-brand-gold)' : 'white'} stroke="var(--hw-brand-red)" strokeWidth="2" />
      </g>}
      <g className="circuit-supply">
        <rect x="38" y="124" width="124" height="72" fill="white" stroke="var(--hw-border)" />
        <path d="M100 100 V136 M74 136 H126 M84 151 H116 M74 166 H126 M84 181 H116 M100 181 V220" stroke="currentColor" strokeWidth="3" />
        <text x="100" y="60" textAnchor="middle">Supply · {circuit.voltage} V</text>
        <text x="125" y="105">+</text><text x="125" y="225">−</text>
        <text x="100" y="260" textAnchor="middle">{circuit.closed ? '' : 'Supply off'}</text>
      </g>
      {preview.parts.map(partSymbol)}
      {terminal('supply:+', 'supply positive')}{terminal('supply:-', 'supply negative')}
      {preview.parts.filter(part => part.kind === 'junction').map(part => terminal(`${part.id}:a`, 'wire junction'))}
      {preview.parts.filter(part => part.kind !== 'junction').flatMap(part => [terminal(`${part.id}:a`, `${part.kind} ${part.id} terminal A`), terminal(`${part.id}:b`, `${part.kind} ${part.id} terminal B`)])}
      {selected?.kind === 'wire' && (() => {
        const wire = circuit.wires.find(item => item.id === selected.id)
        if (!wire) return null
        return (['from', 'to'] as const).map(end => {
          const p = drag?.kind === 'endpoint' && drag.id === wire.id && drag.end === end ? dropPoint! : positions[wire[end]]
          return <circle key={end} className="circuit-wire-handle" cx={p.x} cy={p.y} r="11" fill="var(--hw-secondary-blue)" stroke="white" strokeWidth="2"
            onPointerDown={e => start(e, { kind: 'endpoint', id: wire.id, end, origin: p, allowClickConnect: true })} />
        })
      })()}
      {wireHit && <circle cx={wireHit.point.x} cy={wireHit.point.y} r="12" fill="var(--hw-brand-gold)" pointerEvents="none" />}
      {target && <circle className="circuit-snap-target" cx={positions[target].x} cy={positions[target].y} r="23" fill="none" stroke="var(--hw-brand-gold)" strokeWidth="4" pointerEvents="none" />}
      {pending && positions[pending] && <circle cx={positions[pending].x} cy={positions[pending].y} r="20" fill="none" stroke="var(--hw-brand-gold)" strokeWidth="3" pointerEvents="none" />}
      </g>
    </svg>
  </div>
}
