import type { BeepTone } from './drillTypes'

export type BeepProfileId = 'headphone' | 'low' | 'chime' | 'classic' | 'sharp'

export interface BeepProfileInfo {
  id: BeepProfileId
  label: string
  description: string
}

export const BEEP_PROFILES: BeepProfileInfo[] = [
  {
    id: 'headphone',
    label: 'Warm Headphone',
    description: 'Smooth 1050 Hz tone — crisp without ear fatigue in headphones',
  },
  {
    id: 'low',
    label: 'Low & Deep',
    description: 'Punchy 660 Hz tone — gentle at higher volumes',
  },
  {
    id: 'chime',
    label: 'Soft Chime',
    description: 'Rising/falling tonal chime — great for dry-fire at home',
  },
  {
    id: 'classic',
    label: 'Classic Timer',
    description: 'Traditional 1850 Hz shot-timer beep, slightly softened',
  },
  {
    id: 'sharp',
    label: 'Range Piercer',
    description: 'High 2450 Hz buzzer — cuts through heavy ear-pro outdoors',
  },
]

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
  public volume = 0.75
  public profile: BeepProfileId = 'headphone'

  public configure(opts: {
    muted?: boolean
    voiceEnabled?: boolean
    volume?: number
    profile?: BeepProfileId
  }): void {
    if (opts.muted !== undefined) this.muted = opts.muted
    if (opts.voiceEnabled !== undefined) this.voiceEnabled = opts.voiceEnabled
    if (opts.volume !== undefined) this.volume = opts.volume
    if (opts.profile !== undefined) this.profile = opts.profile
  }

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
    attackSec = 0.006,
  ): void {
    if (this.muted) return
    const ctx = this.ensureContext()
    if (!ctx) return

    const now = ctx.currentTime + offsetSec
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const peak = Math.max(0.03, Math.min(1, this.volume * gainScale))

    osc.type = type
    osc.frequency.setValueAtTime(freq, now)

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(peak, now + attackSec)
    gain.gain.setValueAtTime(
      peak,
      now + Math.max(attackSec + 0.008, durationSec - 0.02),
    )
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec)

    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + durationSec + 0.015)
  }

  public playBeep(tone: BeepTone, overrideProfile?: BeepProfileId): void {
    if (this.muted) return
    const p = overrideProfile ?? this.profile

    switch (p) {
      case 'headphone':
        if (tone === 'start') {
          this.playOsc(1050, 0.21, 'sine', 0, 0.65, 0.008)
          this.playOsc(1050, 0.21, 'triangle', 0, 0.2, 0.008)
        } else if (tone === 'par') {
          this.playOsc(780, 0.1, 'sine', 0, 0.6, 0.008)
          this.playOsc(780, 0.12, 'sine', 0.13, 0.6, 0.008)
        } else {
          this.playOsc(680, 0.055, 'sine', 0, 0.45, 0.004)
        }
        break

      case 'low':
        if (tone === 'start') {
          this.playOsc(660, 0.23, 'sine', 0, 0.72, 0.008)
          this.playOsc(330, 0.23, 'triangle', 0, 0.22, 0.008)
        } else if (tone === 'par') {
          this.playOsc(495, 0.11, 'sine', 0, 0.65, 0.008)
          this.playOsc(495, 0.13, 'sine', 0.14, 0.65, 0.008)
        } else {
          this.playOsc(440, 0.06, 'triangle', 0, 0.48, 0.004)
        }
        break

      case 'chime':
        if (tone === 'start') {
          this.playOsc(880, 0.12, 'sine', 0, 0.55, 0.008)
          this.playOsc(1174.66, 0.18, 'sine', 0.07, 0.55, 0.008)
        } else if (tone === 'par') {
          this.playOsc(880, 0.11, 'sine', 0, 0.5, 0.008)
          this.playOsc(659.25, 0.16, 'sine', 0.11, 0.52, 0.008)
        } else {
          this.playOsc(740, 0.05, 'sine', 0, 0.4, 0.004)
        }
        break

      case 'classic':
        if (tone === 'start') {
          this.playOsc(1850, 0.22, 'triangle', 0, 0.65, 0.005)
          this.playOsc(1850, 0.22, 'sine', 0, 0.35, 0.005)
        } else if (tone === 'par') {
          this.playOsc(1350, 0.11, 'triangle', 0, 0.6, 0.005)
          this.playOsc(1350, 0.13, 'triangle', 0.15, 0.6, 0.005)
        } else {
          this.playOsc(1000, 0.055, 'triangle', 0, 0.5, 0.004)
        }
        break

      case 'sharp':
        if (tone === 'start') {
          this.playOsc(2450, 0.24, 'square', 0, 0.45, 0.004)
          this.playOsc(2450, 0.24, 'sine', 0, 0.4, 0.004)
        } else if (tone === 'par') {
          this.playOsc(1520, 0.11, 'triangle', 0, 0.7, 0.004)
          this.playOsc(1520, 0.13, 'triangle', 0.15, 0.7, 0.004)
        } else {
          this.playOsc(1080, 0.055, 'triangle', 0, 0.55, 0.004)
        }
        break
    }
  }

  public playRestChime(): void {
    if (this.muted) return
    this.playOsc(587.33, 0.09, 'sine', 0, 0.28, 0.008)
    this.playOsc(783.99, 0.13, 'sine', 0.09, 0.24, 0.008)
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
