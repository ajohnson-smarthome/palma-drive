export class DriveClock {
  private readonly step: number
  private startedAt?: number
  private last = 0
  private completedSteps = 0

  constructor(step: number) {
    this.step = step
  }

  advance(time: number) {
    if (this.startedAt === undefined) {
      this.startedAt = this.last = time
    }
    const delta = (time - this.last) / 1000
    // OS sleep can suspend animation without sending blur or visibility events.
    if (delta > 2) {
      this.reset()
      return { steps: 0, alpha: 0, delta: 0, interrupted: true }
    }
    this.last = time
    // Count ticks from the start of this continuous stretch of active driving.
    const elapsedSteps = (time - this.startedAt) / 1000 / this.step
    const target = Math.floor(elapsedSteps)
    const steps = target - this.completedSteps
    this.completedSteps = target
    return { steps, alpha: elapsedSteps - target, delta, interrupted: false }
  }

  reset() {
    this.startedAt = undefined
    this.completedSteps = 0
  }
}
