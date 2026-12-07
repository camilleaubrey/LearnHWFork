import type { Point } from './circuitGraph'

export interface CircuitView { x: number; y: number; scale: number }

export function canvasPoint(view: CircuitView, point: Point): Point {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale }
}

/** Keep the circuit point under the cursor fixed throughout a pinch gesture. */
export function zoomView(view: CircuitView, point: Point, delta: number): CircuitView {
  const scale = Math.max(.05, Math.min(8, view.scale * Math.exp(-delta * .01)))
  const anchor = canvasPoint(view, point)
  return { x: point.x - anchor.x * scale, y: point.y - anchor.y * scale, scale }
}

export function panView(view: CircuitView, dx: number, dy: number): CircuitView {
  return { ...view, x: view.x - dx, y: view.y - dy }
}
