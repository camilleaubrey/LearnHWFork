import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { MetricsDisplay, WidgetShell } from '../components/widget'
import CircuitBoard, { type CircuitSelection } from '../components/CircuitBoard'
import { calculateCircuit, exampleCircuit, terminalPositions, type CircuitPart, type CircuitSettings } from '../utils/circuitGraph'
import { CIRCUIT_STORAGE_KEY, emptyCircuitLibrary, parseCircuitLibrary } from '../utils/circuitStorage'
import './CircuitExplorer.css'

export default function CircuitExplorer() {
  const [initial] = useState(() => {
    try {
      return { library: parseCircuitLibrary(localStorage.getItem(CIRCUIT_STORAGE_KEY)), warning: '' }
    } catch {
      return { library: emptyCircuitLibrary(), warning: 'Your previous circuit could not be restored. Starting with the default circuit.' }
    }
  })
  const [library, setLibrary] = useState(initial.library)
  const [storageError, setStorageError] = useState(false)
  const [name, setName] = useState('')
  const [message, setMessage] = useState(initial.warning)
  const [selected, setSelected] = useState<CircuitSelection>(null)
  const [pending, setPending] = useState<string | null>(null)
  const [from, setFrom] = useState('supply:+')
  const [to, setTo] = useState('supply:-')
  const [past, setPast] = useState<CircuitSettings[]>([])
  const [future, setFuture] = useState<CircuitSettings[]>([])
  const circuit = library.current
  const result = useMemo(() => calculateCircuit(circuit), [circuit])
  const positions = terminalPositions(circuit)
  const selectedPart = selected?.kind === 'part' ? circuit.parts.find(part => part.id === selected.id) : undefined
  const selectedWire = selected?.kind === 'wire' ? circuit.wires.find(wire => wire.id === selected.id) : undefined

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(CIRCUIT_STORAGE_KEY, JSON.stringify(library))
        setStorageError(false)
      } catch { setStorageError(true) }
    }, 150)
    // Flush the latest setup on navigation as well as during editing.
    const flush = () => {
      try { localStorage.setItem(CIRCUIT_STORAGE_KEY, JSON.stringify(library)) } catch { /* The visible error is set by the timer. */ }
    }
    window.addEventListener('pagehide', flush)
    return () => { window.clearTimeout(timer); window.removeEventListener('pagehide', flush); flush() }
  }, [library])

  function change(next: CircuitSettings) {
    setPast(previous => [...previous.slice(-49), circuit])
    setFuture([])
    setLibrary(previous => ({ ...previous, current: next }))
  }

  function undo() {
    if (!past.length) return
    setFuture(previous => [circuit, ...previous])
    setLibrary(previous => ({ ...previous, current: past[past.length - 1] }))
    setPast(previous => previous.slice(0, -1))
    setPending(null)
    setMessage('Undid the last circuit edit.')
  }

  function redo() {
    if (!future.length) return
    setPast(previous => [...previous, circuit])
    setLibrary(previous => ({ ...previous, current: future[0] }))
    setFuture(previous => previous.slice(1))
    setPending(null)
    setMessage('Redid the circuit edit.')
  }

  function partName(part: CircuitPart, settings = circuit) {
    const sameKind = settings.parts.filter(item => item.kind === part.kind)
    return `${part.kind[0].toUpperCase()}${part.kind.slice(1)} ${sameKind.findIndex(item => item.id === part.id) + 1}`
  }

  function terminalName(id: string) {
    if (id === 'supply:+') return 'Supply +'
    if (id === 'supply:-') return 'Supply −'
    const part = circuit.parts.find(item => id.startsWith(`${item.id}:`))
    return part ? `${partName(part)}${part.kind === 'junction' ? '' : ` · ${id.endsWith(':a') ? 'A' : 'B'}`}` : id
  }

  function addPart(kind: CircuitPart['kind']) {
    let slot = 0
    while (circuit.parts.some(part => Math.abs(part.x - (360 + slot % 3 * 230)) < 140 && Math.abs(part.y - (120 + Math.floor(slot / 3) * 180)) < 120)) slot++
    const part = { id: crypto.randomUUID(), kind, resistance: 10, rotation: 0, x: 360 + slot % 3 * 230, y: 120 + Math.floor(slot / 3) * 180 }
    change({ ...circuit, parts: [...circuit.parts, part] })
    setSelected({ kind: 'part', id: part.id })
    setMessage(`Added ${kind}. Drag from a red terminal to another component to connect it.`)
  }

  function connect(a: string, b: string) {
    if (!positions[a] || !positions[b] || a === b) { setMessage('Choose two different terminals.'); return }
    if (circuit.wires.some(wire => (wire.from === a && wire.to === b) || (wire.from === b && wire.to === a))) {
      setMessage('Those terminals are already connected by a wire.')
      return
    }
    const wire = { id: crypto.randomUUID(), from: a, to: b }
    change({ ...circuit, wires: [...circuit.wires, wire] })
    setSelected({ kind: 'wire', id: wire.id })
    setMessage(`Connected ${terminalName(a)} to ${terminalName(b)}.`)
  }

  function pickTerminal(id: string) {
    setSelected(null)
    if (!pending || !positions[pending]) {
      setPending(id)
      setMessage(`Start: ${terminalName(id)}. Select another terminal to finish the wire.`)
    } else {
      if (pending !== id) connect(pending, id)
      setPending(null)
    }
  }

  function removeSelected() {
    if (selectedPart) {
      const endpoints = new Set([`${selectedPart.id}:a`, `${selectedPart.id}:b`])
      change({ ...circuit, parts: circuit.parts.filter(part => part.id !== selectedPart.id), wires: circuit.wires.filter(wire => !endpoints.has(wire.from) && !endpoints.has(wire.to)) })
      setMessage('Component and its attached wires removed. Use Undo to restore them.')
    } else if (selectedWire) {
      change({ ...circuit, wires: circuit.wires.filter(wire => wire.id !== selectedWire.id) })
      setMessage('Wire removed. Use Undo to restore it.')
    }
    setSelected(null)
    setPending(null)
  }

  function load(next: CircuitSettings) {
    change(structuredClone(next))
    setSelected(null)
    setPending(null)
  }

  function saveCircuit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    const saved = { id: crypto.randomUUID(), name: trimmed, settings: structuredClone(circuit) }
    setLibrary(previous => ({ ...previous, saved: [...previous.saved, saved] }))
    setName('')
    setMessage(`Saved “${trimmed}”.`)
  }

  const status = {
    running: 'Complete circuit. Readings follow the connections you built.',
    open: 'No complete path through the supply. Connect both sides of a bulb or resistor to make a loop.',
    off: 'Supply voltage is 0 V. No current flows.',
    'switch-open': 'The supply switch is open. No current flows.',
    short: 'Short circuit: wires connect the supply terminals without resistance. Remove or reconnect a wire. An ideal supply has no finite current reading here.',
  }[result.status]
  const terminalOptions = Object.keys(positions).map(id => <option key={id} value={id}>{terminalName(id)}</option>)
  const selectedReading = selectedPart ? result.readings[selectedPart.id] : undefined

  return <main className="page circuit-page">
    <div className="container container--wide">
      <p className="eyebrow">Physics · Electricity</p>
      <h1 className="h1 red">Circuit Explorer</h1>
      <p>Add bulbs, resistors, and wires. Build your own series, parallel, or mixed circuit.</p>
      <WidgetShell className="circuit-builder-shell" controls={<>
        <section className="panel circuit-controls">
          <h2 className="h5">Build your circuit</h2>
          <label htmlFor="circuit-voltage">Supply voltage <output>{circuit.voltage.toFixed(1)} V</output></label>
          <input className="range" id="circuit-voltage" type="range" min="0" max="12" step="0.5" value={circuit.voltage} onChange={e => change({ ...circuit, voltage: Number(e.target.value) })} />
          <button className="btn" aria-pressed={circuit.closed} onClick={() => change({ ...circuit, closed: !circuit.closed })}>{circuit.closed ? 'Open supply switch' : 'Close supply switch'}</button>
          <div className="circuit-button-row">
            <button className="btn btn--outline" onClick={() => addPart('bulb')}>Add bulb</button>
            <button className="btn btn--outline" onClick={() => addPart('resistor')}>Add resistor</button>
            <button className="btn btn--outline" onClick={() => addPart('junction')}>Add junction</button>
          </div>
          <p className="circuit-hint">Add as many as you need. New components start unconnected.</p>
          <div className="circuit-button-row"><button className="btn btn--outline" disabled={!past.length} onClick={undo}>Undo</button><button className="btn btn--outline" disabled={!future.length} onClick={redo}>Redo</button></div>
        </section>
        <section className="panel circuit-controls">
          <h2 className="h5">Connect wires</h2>
          <p className="circuit-hint"><strong>Drag a red terminal</strong> onto another terminal, bulb, or resistor. Release when the target glows gold. Share terminals to create branches.</p>
          <details className="circuit-wire-options">
            <summary>Choose terminals by name</summary>
            <div className="circuit-wire-options__fields">
              <label htmlFor="wire-from">Start terminal</label>
              <select id="wire-from" className="select" value={positions[from] ? from : 'supply:+'} onChange={e => setFrom(e.target.value)}>{terminalOptions}</select>
              <label htmlFor="wire-to">End terminal</label>
              <select id="wire-to" className="select" value={positions[to] ? to : 'supply:-'} onChange={e => setTo(e.target.value)}>{terminalOptions}</select>
              <button className="btn btn--outline" onClick={() => { connect(positions[from] ? from : 'supply:+', positions[to] ? to : 'supply:-'); setPending(null) }}>Add wire</button>
            </div>
          </details>
          {pending && positions[pending] && <button className="btn btn--ghost" onClick={() => { setPending(null); setMessage('Wire cancelled.') }}>Cancel wire</button>}
        </section>
        <section className="panel circuit-controls">
          <h2 className="h5">{selectedPart ? partName(selectedPart) : selectedWire ? 'Selected wire' : 'Selection'}</h2>
          {selectedPart && selectedPart.kind !== 'junction' ? <>
            <label htmlFor="part-resistance">Resistance <output>{selectedPart.resistance} Ω</output></label>
            <input className="range" id="part-resistance" type="range" min="5" max="100" step="5" value={selectedPart.resistance} onChange={e => change({ ...circuit, parts: circuit.parts.map(part => part.id === selectedPart.id ? { ...part, resistance: Number(e.target.value) } : part) })} />
            <label htmlFor="part-rotation">Rotation <output>{selectedPart.rotation ?? 0}°</output></label>
            <input className="range" id="part-rotation" type="range" min="0" max="360" step="1" value={selectedPart.rotation ?? 0} onChange={e => change({ ...circuit, parts: circuit.parts.map(part => part.id === selectedPart.id ? { ...part, rotation: Number(e.target.value) } : part) })} />
            <label htmlFor="part-angle">Angle in degrees</label>
            <input className="input" id="part-angle" type="number" min="0" max="360" step="1" value={selectedPart.rotation ?? 0} onChange={e => {
              if (!e.target.value) return
              const angle = Number(e.target.value)
              if (Number.isFinite(angle)) change({ ...circuit, parts: circuit.parts.map(part => part.id === selectedPart.id ? { ...part, rotation: Math.min(360, Math.max(0, Math.round(angle))) } : part) })
            }} />
            <p className="circuit-hint">Drag the component’s gold rotation handle, or set any angle from 0° to 360°.</p>
            {selectedReading && <p>{result.status === 'short' ? 'Readings unavailable during a supply short.' : `${selectedReading.current.toFixed(3)} A · ${selectedReading.voltage.toFixed(2)} V · ${selectedReading.power.toFixed(2)} W`}</p>}
          </> : <p className="circuit-hint">{selectedWire ? 'Drag a blue wire end onto a different bulb, resistor, or terminal to reconnect it. The gold square changes the route.' : selectedPart ? 'Connect several wires here to create a shared electrical node.' : 'Select a component to rotate it or change its resistance. Drag red terminals to add wires.'}</p>}
          {(selectedPart || selectedWire) && <button className="btn btn--outline" onClick={removeSelected}>Remove {selectedWire ? 'wire' : 'component'}</button>}
        </section>
        <section className="panel circuit-library">
          <h2 className="h5">My circuits</h2>
          <p className="circuit-hint">Your setup and named configurations stay in this browser.</p>
          <form onSubmit={saveCircuit}>
            <label htmlFor="circuit-save-name">Configuration name</label>
            <input className="input" id="circuit-save-name" value={name} maxLength={60} placeholder="e.g. Two bulbs in parallel" onChange={e => setName(e.target.value)} required />
            <button className="btn" type="submit" disabled={!name.trim()}>Save configuration</button>
          </form>
          {storageError && <p role="alert">Browser storage is unavailable or full. Keep this page open to retain your changes.</p>}
          {library.saved.length === 0 ? <p>No named configurations yet.</p> : <ul className="circuit-saved-list">{library.saved.map(saved => <li key={saved.id}>
            <strong>{saved.name}</strong>
            <p className="circuit-hint">{saved.settings.voltage} V · {saved.settings.parts.filter(part => part.kind !== 'junction').length} components · {saved.settings.wires.length} wires</p>
            <div className="circuit-button-row">
              <button className="btn btn--outline" aria-label={`Load ${saved.name}`} onClick={() => { load(saved.settings); setMessage(`Loaded “${saved.name}”.`) }}>Load</button>
              <button className="btn btn--ghost" aria-label={`Delete ${saved.name}`} onClick={() => { setLibrary(previous => ({ ...previous, saved: previous.saved.filter(item => item.id !== saved.id) })); setMessage(`Deleted “${saved.name}”.`) }}>Delete</button>
            </div>
          </li>)}</ul>}
        </section>
      </>}>
        <section className="panel">
          <div className="circuit-heading"><h2 className="h5">Circuit workbench</h2><span className="badge badge--neutral">{circuit.parts.filter(part => part.kind !== 'junction').length} components · {circuit.wires.length} wires</span></div>
          <div className="circuit-button-row circuit-presets">
            <button className="btn btn--outline" onClick={() => { load(exampleCircuit('series')); setMessage('Loaded two 10 Ω bulbs in series. Use Undo to return to your circuit.') }}>Series example</button>
            <button className="btn btn--outline" onClick={() => { load(exampleCircuit('parallel')); setMessage('Loaded two 10 Ω bulbs in parallel. Use Undo to return to your circuit.') }}>Parallel example</button>
            <button className="btn btn--ghost" onClick={() => { load(exampleCircuit()); setMessage('Reset circuit. Named saves are kept; Undo restores your layout.') }}>Reset circuit</button>
            <button className="btn btn--ghost" onClick={() => { load({ voltage: circuit.voltage, closed: true, parts: [], wires: [] }); setMessage('Empty workbench. Add components and connect their terminals. Undo restores your circuit.') }}>Clear workbench</button>
          </div>
          <p className="circuit-hint">Drag red terminals to connect wires. Select a component and drag its gold handle to rotate it. Select a wire and drag a blue end to reconnect it. Crossing wires connect only at shared terminals or junctions.</p>
          <CircuitBoard circuit={circuit} result={result} selected={selected} pending={pending} onSelect={setSelected} onConnect={pickTerminal} onWireConnect={(a, b) => { setPending(null); connect(a, b) }} onChange={change} onMessage={setMessage} />
          <p className="circuit-action-message" role="status">{message || 'Drag from a red terminal to another component to connect a wire.'}</p>
          <MetricsDisplay className="circuit-metrics" metrics={[
            { label: 'Supply voltage', value: `${circuit.voltage.toFixed(1)} V` },
            { label: 'Supply current', value: result.current === null ? '—' : `${result.current.toFixed(3)} A` },
            { label: 'Equivalent resistance', value: Number.isFinite(result.equivalentResistance) ? `${result.equivalentResistance.toFixed(2)} Ω` : 'Open circuit' },
            { label: 'Total power', value: result.current === null ? '—' : `${(circuit.voltage * result.current).toFixed(2)} W` },
          ]} />
          <p className={`circuit-status${result.status === 'short' ? ' circuit-status--short' : ''}`} role="status">{status}</p>
        </section>
        <section className="panel circuit-explanation">
          <h2 className="h5">Component readings</h2>
          <div className="circuit-table-scroll"><table className="table">
            <thead><tr><th scope="col">Component</th><th scope="col">Resistance</th><th scope="col">Voltage</th><th scope="col">Current</th><th scope="col">Power</th></tr></thead>
            <tbody>{circuit.parts.filter(part => part.kind !== 'junction').map(part => {
              const r = result.readings[part.id]
              return <tr key={part.id}><th scope="row"><button className="circuit-text-button" onClick={() => setSelected({ kind: 'part', id: part.id })}>{partName(part)}</button></th><td>{part.resistance} Ω</td><td>{result.status === 'short' ? '—' : `${r.voltage.toFixed(2)} V`}</td><td>{result.status === 'short' ? '—' : `${r.current.toFixed(3)} A`}</td><td>{result.status === 'short' ? '—' : `${r.power.toFixed(2)} W`}</td></tr>
            })}</tbody>
          </table></div>
          {!circuit.parts.some(part => part.kind !== 'junction') && <p>Add a bulb or resistor to see readings.</p>}
        </section>
        <section className="panel circuit-explanation">
          <h2 className="h5">Try series and parallel</h2>
          <p><strong>Series:</strong> connect components end to end in one loop. The same current passes through each, and resistances add.</p>
          <p><strong>Parallel:</strong> connect each branch between the same two terminals. Each branch gets the same voltage, and the supply current is the sum of the branch currents. Use shared terminals or junctions to split and rejoin branches.</p>
          <p>At 6 V, two 10 Ω bulbs draw 0.30 A in series, or 0.60 A per bulb (1.20 A total) in parallel. Try the examples, then reconnect their wires.</p>
          <p>This model uses ideal wires and a supply with a master switch. Bulbs have constant resistance; their glow follows power relative to 14.4 W. Real bulb resistance changes as the filament heats.</p>
        </section>
      </WidgetShell>
    </div>
  </main>
}
