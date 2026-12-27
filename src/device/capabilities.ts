export interface WebGlCapabilities {
  readonly version: string;
  readonly shadingLanguage: string;
  readonly maxTextureSize: number;
  readonly maxCubeMapSize: number;
  readonly maxRenderbufferSize: number;
  readonly maxTextureUnits: number;
  readonly renderer: string | null;
  readonly extensions: readonly string[];
}

export interface DeviceCapabilities {
  readonly cssWidth: number;
  readonly cssHeight: number;
  readonly aspectRatio: number;
  readonly devicePixelRatio: number;
  readonly orientation: 'portrait' | 'landscape';
  readonly touch: boolean;
  readonly coarsePointer: boolean;
  readonly hover: boolean;
  readonly hardwareConcurrency: number | null;
  readonly deviceMemoryGb: number | null;
  readonly webgl: WebGlCapabilities | null;
  readonly reducedMotion: boolean;
}

interface NavigatorWithMemory extends Navigator {
  readonly deviceMemory?: number;
}

/**
 * Feature detection only: no User-Agent parsing or GPU-name blacklists.
 * The information is advisory; Auto quality still learns from real frame timings.
 */
export function probeDeviceCapabilities(
  win: Window = window,
  nav: Navigator = navigator,
): DeviceCapabilities {
  const viewport = win.visualViewport;
  const cssWidth = Math.max(1, Math.round(viewport?.width ?? win.innerWidth));
  const cssHeight = Math.max(1, Math.round(viewport?.height ?? win.innerHeight));
  const coarsePointer = typeof win.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches;
  const hover = typeof win.matchMedia === 'function' ? win.matchMedia('(hover: hover)').matches : true;
  const reducedMotion =
    typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const memory = (nav as NavigatorWithMemory).deviceMemory;

  return {
    cssWidth,
    cssHeight,
    aspectRatio: cssWidth / cssHeight,
    devicePixelRatio: Math.max(0.5, win.devicePixelRatio || 1),
    orientation: cssWidth >= cssHeight ? 'landscape' : 'portrait',
    touch: (nav.maxTouchPoints ?? 0) > 0 || coarsePointer,
    coarsePointer,
    hover,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0
        ? nav.hardwareConcurrency
        : null,
    deviceMemoryGb: typeof memory === 'number' && memory > 0 ? memory : null,
    webgl: probeWebGl(win, nav),
    reducedMotion,
  };
}

export function probeWebGl(win: Window = window, _nav?: Navigator): WebGlCapabilities | null {
  const canvas = win.document.createElement('canvas');
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      failIfMajorPerformanceCaveat: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return null;
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer =
      debugInfo && typeof gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) === 'string'
        ? String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL))
        : typeof gl.getParameter(gl.RENDERER) === 'string'
          ? String(gl.getParameter(gl.RENDERER))
          : null;
    const extensions = (gl.getSupportedExtensions() ?? [])
      .filter(
        (name) =>
          name === 'EXT_color_buffer_float' ||
          name === 'EXT_texture_compression_bptc' ||
          name === 'EXT_texture_compression_s3tc' ||
          name === 'WEBGL_compressed_texture_s3tc' ||
          name === 'WEBGL_compressed_texture_etc' ||
          name === 'WEBGL_compressed_texture_astc' ||
          name === 'OES_texture_float_linear',
      )
      .sort();
    return {
      version: String(gl.getParameter(gl.VERSION)),
      shadingLanguage: String(gl.getParameter(gl.SHADING_LANGUAGE_VERSION)),
      maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
      maxCubeMapSize: Number(gl.getParameter(gl.MAX_CUBE_MAP_TEXTURE_SIZE)),
      maxRenderbufferSize: Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),
      maxTextureUnits: Number(gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)),
      renderer,
      extensions,
    };
  } catch {
    return null;
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
  }
}
