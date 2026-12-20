# Space Battler Backend

The backend's sole role is offline procedural hull geometry validation against the
frontend renderer sources:
- `frontend/src/canvas/lightHullDepth.ts` (`strike_craft`, `corvette`)
- `frontend/src/canvas/capitalHullDepth.ts` (`cruiser`, `battleship`)
- `frontend/src/canvas/shipRenderer.ts` (battleship rectangular engine nozzles)
- `frontend/src/engine/shieldGeometry.ts` (`shieldEnvelopeRadius`)

The validator measures the renderer's filled hull paths using the Shoelace
formula: Terran and Alien hulls must have less than 5% area difference and remain
within the 1.40x light-hull shield bubble (capitals use a 1.68x base envelope).
Parsers must raise `ValueError` with the missing anchor name rather than
brittle `.split()` chains that throw `IndexError` after renderer refactors.

## Development Commands

```bash
uv run pytest -q

uv run ruff check .

uv run ruff format .
```
