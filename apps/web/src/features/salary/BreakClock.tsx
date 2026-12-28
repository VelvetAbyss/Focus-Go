import { AppNumber, AppNumberGroup } from '../../shared/ui/AppNumber'

const digits = { minimumIntegerDigits: 2, useGrouping: false }

// Keep both columns moving forwards even at 59 → 00.
export function BreakClock({ elapsed }: { elapsed: number }) {
  const seconds = Math.max(0, Math.floor(elapsed / 1000))
  return (
    <AppNumberGroup>
      {seconds >= 3600 && <><AppNumber value={Math.floor(seconds / 3600)} trend={1} />:</>}
      <AppNumber value={Math.floor(seconds / 60) % 60} format={digits} trend={1} />:
      <AppNumber value={seconds % 60} format={digits} trend={1} />
    </AppNumberGroup>
  )
}
