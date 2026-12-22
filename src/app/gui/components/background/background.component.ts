import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  ViewChild,
  AfterViewInit,
  ChangeDetectionStrategy,
  inject,
} from '@angular/core';
import { UDSApiService } from '../../../services/uds-api.service';

interface SilkWave {
  points: number[];
  yBase: number;
  amplitude: number;
  speed: number;
  thickness: number;
  offset: number;
  opacity: number;
  // Cached gradient: only depends on canvas width, colors and opacity,
  // so it is rebuilt just on resize / theme change, not on every frame
  gradient?: CanvasGradient;
}

@Component({
  selector: 'uds-background',
  template: '<canvas #backgroundThumbnail class="background-canvas"></canvas>',
  styles: [
    `
      .background-canvas {
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        z-index: -1;
        pointer-events: none;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: false,
})
export class BackgroundComponent implements OnInit, AfterViewInit, OnDestroy {
  private static readonly MAX_CANVAS_WIDTH = 1024;
  private static readonly FRAME_INTERVAL_MS = 1000 / 24;

  private api = inject(UDSApiService);

  @ViewChild('backgroundThumbnail', { static: false }) canvasRef!: ElementRef<HTMLCanvasElement>;

  private ctx!: CanvasRenderingContext2D | null;
  private waves: SilkWave[] = [];
  private animationFrameId?: number;
  private time = 0;
  private lastFrameAt = 0;
  private isDark = false;

  get isEnabled(): boolean {
    return this.api.config.allow_animated_backgrounds === true;
  }

  ngOnInit(): void {}

  ngAfterViewInit(): void {
    this.tryStart();
  }

  private tryStart(attempts = 0): void {
    if (this.isEnabled) {
      this.initCanvas();
      this.animate();
    } else if (attempts < 10) {
      setTimeout(() => this.tryStart(attempts + 1), 500);
    }
  }

  @HostListener('window:resize')
  onResize(): void {
    if (!this.waves.length) return;
    // Wave geometry is expressed in canvas buffer coordinates, so it must be
    // recalculated whenever the buffer size changes (fixes misplaced waves)
    this.setCanvasSize();
    this.createWaves();
    this.rebuildGradients();
  }

  private initCanvas(): void {
    const canvas = this.canvasRef.nativeElement;
    this.ctx = canvas.getContext('2d');
    this.setCanvasSize();
    this.createWaves();
    this.rebuildGradients();
  }

  private setCanvasSize(): void {
    const canvas = this.canvasRef.nativeElement;
    // Cap the backing store size: this is a fullscreen canvas stretched by CSS,
    // and soft gradient waves gain nothing from native-resolution buffers on
    // 4K/HDR displays (huge VRAM + bandwidth cost, critical on integrated GPUs)
    const scale = Math.min(1, BackgroundComponent.MAX_CANVAS_WIDTH / Math.max(window.innerWidth, 1));
    canvas.width = Math.max(1, Math.round(window.innerWidth * scale));
    canvas.height = Math.max(1, Math.round(window.innerHeight * scale));
  }

  private createWaves(): void {
    this.waves = [];
    // Geometry uses the canvas buffer height, so it stays proportional
    // to the CSS-stretched size
    const h = this.canvasRef.nativeElement.height;
    const count = 4;
    for (let i = 0; i < count; i++) {
      this.waves.push({
        points: [],
        yBase: h * (0.3 + i * 0.15),
        amplitude: h * (0.05 + Math.random() * 0.05),
        speed: 0.01 + Math.random() * 0.02,
        thickness: h * (0.1 + Math.random() * 0.1),
        offset: Math.random() * Math.PI * 2,
        opacity: 0.06 + Math.random() * 0.08,
      });
    }
  }

  private rebuildGradients(): void {
    if (!this.ctx) return;

    // Theme class is applied to <html> (see UDSApiService.applyTheme)
    // Base colors for the lines
    const mainColor = this.isDark ? '100, 140, 255' : '60, 100, 200';
    const accentColor = this.isDark ? '160, 100, 255' : '100, 60, 180';

    this.waves.forEach((wave, index) => {
      const gradient = this.ctx!.createLinearGradient(0, 0, this.ctx!.canvas.width, 0);
      gradient.addColorStop(0, `rgba(${mainColor}, 0)`);
      gradient.addColorStop(0.5, `rgba(${index % 2 === 0 ? mainColor : accentColor}, ${wave.opacity})`);
      gradient.addColorStop(1, `rgba(${mainColor}, 0)`);
      wave.gradient = gradient;
    });
  }

  private animate(ts?: number): void {
    if (!this.ctx) return;

    // Throttle: recomposing a fullscreen canvas at display refresh rate is
    // very expensive on high-dpi displays; silk waves are slow enough that
    // 24 fps is visually identical
    if (ts === undefined || ts - this.lastFrameAt >= BackgroundComponent.FRAME_INTERVAL_MS) {
      this.lastFrameAt = ts ?? 0;
      this.drawFrame();
    }

    this.animationFrameId = requestAnimationFrame((next) => this.animate(next));
  }

  private drawFrame(): void {
    if (!this.ctx) return;

    this.ctx.clearRect(0, 0, this.ctx.canvas.width, this.ctx.canvas.height);
    // Was 0.25 per frame at ~60fps (15 units/s); drawing at 24fps,
    // scaled to 0.625 to keep the same speed
    this.time += 0.625;

    // Theme class is applied to <html> (see UDSApiService.applyTheme)
    const isDark = document.documentElement.classList.contains('dark-theme');
    if (isDark !== this.isDark) {
      this.isDark = isDark;
      this.rebuildGradients();
    }

    this.waves.forEach((wave) => {
      this.ctx!.beginPath();
      this.ctx!.strokeStyle = wave.gradient!;
      this.ctx!.lineWidth = wave.thickness;
      this.ctx!.lineCap = 'round';
      this.ctx!.lineJoin = 'round';

      let x = 0;
      const step = 20;

      for (x = -step; x <= this.ctx!.canvas.width + step; x += step) {
        // Combined sinusoidal wave movement
        // Increase frequency multipliers to make waves more visible
        const y =
          wave.yBase +
          Math.sin(x * 0.001 + this.time * wave.speed + wave.offset) * wave.amplitude +
          Math.cos(x * 0.003 + this.time * wave.speed * 0.5) * (wave.amplitude * 0.4);

        if (x === -step) {
          // first point
          this.ctx!.moveTo(x, y);
        } else {
          this.ctx!.lineTo(x, y);
        }
      }

      this.ctx!.stroke();
    });
  }

  ngOnDestroy(): void {
    if (this.animationFrameId) {
      cancelAnimationFrame(this.animationFrameId);
    }
  }
}
