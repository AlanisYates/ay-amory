import type { BeepTone } from './drillTypes'

interface WakeLockSentinelLike {
  release: () => Promise<void>
}

export class DrillAudioEngine {
  private ctx: AudioContext | null = null
  private keepAliveOsc: OscillatorNode | null = null
  private keepAliveGain: GainNode | null = null
  private wakeLock: WakeLockSentinelLike | null = null
  private keepAliveActive = false

  public muted = false
  public voiceEnabled = true
  public volume = 0.85

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!AudioCtx) return null
    if (!this.ctx) {
      this.ctx = new AudioCtx()
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {})
    }
    return this.ctx
  }

  /**
   * Keeps Bluetooth ear-pro audio stream awake with an inaudible carrier
   * so sudden start/par beeps aren't clipped by headset power-saving sleep.
   */
  public startKeepAlive(): boolean {
    const ctx = this.ensureContext()
    if (!ctx || this.keepAliveActive) return this.keepAliveActive
    try {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = 30
      gain.gain.value = 0.0001
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start()
      this.keepAliveOsc = osc
      this.keepAliveGain = gain
      this.keepAliveActive = true
    } catch {
      this.keepAliveActive = false
    }
    return this.keepAliveActive
  }

  public stopKeepAlive(): void {
    if (this.keepAliveOsc) {
      try {
        this.keepAliveOsc.stop()
        this.keepAliveOsc.disconnect()
      } catch {
        // ignore
      }
      this.keepAliveOsc = null
    }
    if (this.keepAliveGain) {
      try {
        this.keepAliveGain.disconnect()
      } catch {
        // ignore
      }
      this.keepAliveGain = null
    }
    this.keepAliveActive = false
  }

  public async acquireWakeLock(): Promise<void> {
    if (typeof navigator === 'undefined') return
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> }
    }
    if (!nav.wakeLock || this.wakeLock) return
    try {
      this.wakeLock = await nav.wakeLock.request('screen')
    } catch {
      this.wakeLock = null
    }
  }

  public async releaseWakeLock(): Promise<void> {
    if (!this.wakeLock) return
    try {
      await this.wakeLock.release()
    } catch {
      // ignore
    }
    this.wakeLock = null
  }

  private playOsc(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    offsetSec = 0,
    gainScale = 1,
  ): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime + offsetSec
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const peak = Math.max(0.05, Math.min(1, this.volume * gainScale))

    osc.type = type
    osc.frequency.setValueAtTime(freq, now)

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(peak, now + 0.004)
    gain.gain.setValueAtTime(peak, now + Math.max(0.01, durationSec - 0.012))
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + durationSec + 0.01)
  }

  public playBeep(tone: BeepTone): void {
    if (this.muted) return
    switch (tone) {
      case 'start':
        // Classic crisp high competition shot-timer BEEP
        this.playOsc(2450, 0.24, 'square', 0, 0.55)
        this.playOsc(2450, 0.24, 'sine', 0, 0.45)
        break
      case 'par':
        // Distinct double-beep so you immediately know par vs start
        this.playOsc(1520, 0.11, 'triangle', 0, 0.75)
        this.playOsc(1520, 0.13, 'triangle', 0.15, 0.75)
        break
      case 'tick':
        // Tight cadence metronome click
        this.playOsc(1080, 0.055, 'triangle', 0, 0.6)
        break
    }
  }

  public playRestChime(): void {
    if (this.muted) return
    this.playOsc(660, 0.09, 'sine', 0, 0.35)
    this.playOsc(880, 0.12, 'sine', 0.09, 0.3)
  }

  public cancelSpeech(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore
      }
    }
  }

  public speak(text: string): Promise<void> {
    if (
      this.muted ||
      !this.voiceEnabled ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      return Promise.resolve()
    }

    return new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        resolve()
      }

      try {
        window.speechSynthesis.cancel()
        const utter = new SpeechSynthesisUtterance(text)
        utter.rate = 1.08
        utter.pitch = 1.0
        utter.volume = Math.max(0.1, Math.min(1, this.volume))
        utter.onend = done
        utter.onerror = done
        window.speechSynthesis.speak(utter)
        // Safety fallback in case browser doesn't emit onend
        const estMs = Math.max(700, Math.min(4500, text.length * 75 + 500))
        window.setTimeout(done, estMs)
      } catch {
        done()
      }
    })
  }

  public dispose(): void {
    this.cancelSpeech()
    this.stopKeepAlive()
    void this.releaseWakeLock()
    if (this.ctx) {
      void this.ctx.close().catch(() => {})
      this.ctx = null
    }
  }
}
