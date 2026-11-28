import { compilePalette, GEOLOGY_BOUNDARY_STYLE, type LayerSpec } from '@layers';

import { CatalogLayer } from './catalog-layer';
import type { RenderTarget } from '../../preview-targets';
import { layerRegistry } from '../layer-registry';

/** Float ramp layer used by the tests, independent of the catalog entries. */
const FLOAT_SPEC = {
  id: 'macro-region',
  labelKey: 'layers.geology',
  kind: 'raster',
  source: 'floatMap',
  dataType: 'float32',
  clipTo: 'world-shape',
  palette: {
    kind: 'ramp',
    stops: [
      { at: 0, color: [0, 0, 0] },
      { at: 1, color: [255, 255, 255] },
    ],
  },
} as const satisfies LayerSpec;

const HEAT_ZONE_SPEC = {
  id: 'heat-zones',
  labelKey: 'layers.heatZones',
  kind: 'raster',
  source: 'heatZoneMap',
  dataType: 'int16',
  boundarySource: 'heat-zone',
  palette: {
    kind: 'discrete',
    colors: [
      [255, 0, 0],
      [0, 255, 0],
    ],
    overflow: 'cycle',
  },
} as const satisfies LayerSpec;

const STYLED_HEAT_ZONE_SPEC = {
  ...HEAT_ZONE_SPEC,
  boundaryStyle: GEOLOGY_BOUNDARY_STYLE,
} as const satisfies LayerSpec;

function heatZoneData(): Int16Array {
  const data = new Int16Array(16);
  for (let y = 0; y < 4; y++) {
    data.set([0, 0, 1, 1], y * 4);
  }
  return data;
}

/** Output buffer mapped one pixel per source cell. */
function targetFor(width: number, height: number): RenderTarget {
  return { width, height, projection: { cellSize: 1, left: 0, top: 0, width, height } };
}

/** Single output pixel covering two source cells (minification). */
function targetForHalf(left = 0, top = 0): RenderTarget {
  return {
    width: 1,
    height: 1,
    projection: { cellSize: 0.5, left, top, width: 1, height: 0.5 },
  };
}

/** The first image is the whole-map overview; the rest are output tiles. */
function targetPixels(images: readonly ImageData[]): number[] {
  return images.slice(1).flatMap(image => [...image.data]);
}

function mockCanvasContext(): { images: ImageData[]; restore: () => void } {
  const images: ImageData[] = [];
  const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: (width: number, height: number) => {
      const image = {
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      } as ImageData;
      images.push(image);
      return image;
    },
    putImageData: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  return { images, restore: () => spy.mockRestore() };
}

describe('CatalogLayer', () => {
  it('validates the typed array constructor and cell count from the spec', () => {
    const world = layerRegistry.raster('world-shape');

    expect(() => new CatalogLayer(world, { width: 2, height: 2 }, new Float32Array(4))).toThrow(
      'Invalid world mask.'
    );
    expect(
      () => new CatalogLayer(FLOAT_SPEC, { width: 2, height: 2 }, new Float32Array(3))
    ).toThrow('data size');
  });

  it('counts the precomputed boundary in the layer buffers', () => {
    const size = { width: 4, height: 4 };
    const plain = new CatalogLayer(layerRegistry.raster('world-shape'), size, new Uint8Array(16));
    const smooth = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array(16),
      undefined,
      {
        shape: 'disc',
      }
    );

    try {
      expect(smooth.bufferBytes - plain.bufferBytes).toBe(16);
    } finally {
      plain.dispose();
      smooth.dispose();
    }
  });

  it('samples raw mask values but paints only the exact inside value', async () => {
    const { images, restore } = mockCanvasContext();
    const layer = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      { width: 3, height: 1 },
      new Uint8Array([0, 1, 2])
    );

    try {
      expect(layer.sample(0, 0)).toBe(0);
      expect(layer.sample(1, 0)).toBe(1);
      expect(layer.sample(3, 0)).toBeUndefined();
      expect(layer.contains(0, 0)).toBe(false);
      expect(layer.contains(1, 0)).toBe(true);
      expect(layer.contains(2, 0)).toBe(false);

      await layer.prepare(new AbortController().signal, targetFor(3, 1));
      const pixels = targetPixels(images);
      expect(pixels).toEqual([0, 0, 0, 0, 16, 42, 67, 255, 0, 0, 0, 0]);
    } finally {
      layer.dispose();
      restore();
    }
  });

  it('clips painting and sampling to another catalog layer', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 2, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 0])
    );
    const noise = new CatalogLayer(FLOAT_SPEC, size, new Float32Array([0.5, 1]), world);

    try {
      expect(noise.sample(0, 0)).toBe(0.5);
      expect(noise.sample(1, 0)).toBeUndefined();
      await noise.prepare(new AbortController().signal, targetFor(2, 1));
      const pixels = targetPixels(images);
      expect(pixels).toEqual([128, 128, 128, 255, 0, 0, 0, 0]);
    } finally {
      world.dispose();
      noise.dispose();
      restore();
    }
  });

  it('uses the continuous world edge when painting a clipped float layer', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 4, height: 4 };
    const mask = new Uint8Array(16);
    mask[5] = mask[6] = mask[9] = mask[10] = 1;
    const values = new Float32Array(16);
    values.fill(0.5);
    const geometry = { shape: 'disc' as const };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      mask,
      undefined,
      geometry
    );
    const noise = new CatalogLayer(FLOAT_SPEC, size, values, world, geometry);
    const screen: RenderTarget = {
      width: 16,
      height: 16,
      projection: { cellSize: 4, left: 0, top: 0, width: 16, height: 16 },
    };

    try {
      await noise.prepare(new AbortController().signal, screen);
      const partial = images
        .slice(1)
        .flatMap(image =>
          Array.from({ length: image.data.length / 4 }, (_, index) => [
            ...image.data.slice(index * 4, index * 4 + 4),
          ])
        )
        .filter(([, , , alpha]) => alpha > 0 && alpha < 255);
      expect(partial.length).toBeGreaterThan(0);
      expect(partial.every(([red]) => red === 128)).toBe(true);
    } finally {
      world.dispose();
      noise.dispose();
      restore();
    }
  });

  it('renders the continuous climate temperature ramp', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 3, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 1, 1])
    );
    const temperature = new CatalogLayer(
      layerRegistry.raster('temperature'),
      size,
      new Float32Array([0, 0.5, 1]),
      world
    );

    try {
      await temperature.prepare(new AbortController().signal, targetFor(3, 1));
      const writePixel = compilePalette(layerRegistry.raster('temperature').palette);
      const expected = [0, 0.5, 1].flatMap(value => {
        const pixels = new Uint8ClampedArray(4);
        writePixel(pixels, 0, value);
        return [...pixels];
      });
      expect(targetPixels(images)).toEqual(expected);
    } finally {
      world.dispose();
      temperature.dispose();
      restore();
    }
  });

  it('renders the continuous climate moisture ramp', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 3, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 1, 1])
    );
    const moisture = new CatalogLayer(
      layerRegistry.raster('climate-moisture'),
      size,
      new Float32Array([0, 0.5, 1]),
      world
    );

    try {
      await moisture.prepare(new AbortController().signal, targetFor(3, 1));
      const writePixel = compilePalette(layerRegistry.raster('climate-moisture').palette);
      const expected = [0, 0.5, 1].flatMap(value => {
        const pixels = new Uint8ClampedArray(4);
        writePixel(pixels, 0, value);
        return [...pixels];
      });
      expect(targetPixels(images)).toEqual(expected);
    } finally {
      world.dispose();
      moisture.dispose();
      restore();
    }
  });

  it('renders discrete catalog colors with cycling overflow', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 3, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 1, 1])
    );
    const regions = new CatalogLayer(
      layerRegistry.raster('macro-region'),
      size,
      new Uint8Array([0, 1, 8]),
      world
    );

    try {
      expect(regions.sample(1, 0)).toBe(1);
      await regions.prepare(new AbortController().signal, targetFor(3, 1));
      const pixels = targetPixels(images);
      expect(pixels).toEqual([46, 125, 50, 255, 124, 179, 66, 255, 46, 125, 50, 255]);
    } finally {
      world.dispose();
      regions.dispose();
      restore();
    }
  });

  it('resolves a heat-zone boundary source at different zoom levels', async () => {
    for (const cellSize of [4, 8]) {
      const { images, restore } = mockCanvasContext();
      const geometry = {
        shape: 'rectangle' as const,
        boundaries: { 'heat-zone': (x: number) => (x < 0.45 ? 0 : 1) },
      };
      const layer = new CatalogLayer(
        HEAT_ZONE_SPEC,
        { width: 4, height: 4 },
        heatZoneData(),
        undefined,
        geometry
      );
      const size = 4 * cellSize;
      const target: RenderTarget = {
        width: size,
        height: size,
        projection: { cellSize, left: 0, top: 0, width: size, height: size },
      };

      try {
        await layer.prepare(new AbortController().signal, target);

        expect(layer.sample(0, 0)).toBe(0);
        expect(layer.sample(3, 0)).toBe(1);
        const pixels = targetPixels(images);
        const hasBlend = Array.from({ length: pixels.length / 4 }, (_, index) => {
          const offset = index * 4;
          return pixels.slice(offset, offset + 4);
        }).some(
          ([red, green, blue, alpha]) =>
            alpha !== undefined &&
            alpha > 0 &&
            !(red === 255 && green === 0 && blue === 0) &&
            !(red === 0 && green === 255 && blue === 0)
        );
        expect(hasBlend).toBe(true);
      } finally {
        layer.dispose();
        restore();
      }
    }
  });

  it('applies declared gutters to a categorical raster', async () => {
    const { images, restore } = mockCanvasContext();
    const geometry = {
      shape: 'rectangle' as const,
      boundaries: { 'heat-zone': (x: number) => (x < 0.45 ? 0 : 1) },
    };
    const layer = new CatalogLayer(
      STYLED_HEAT_ZONE_SPEC,
      { width: 4, height: 4 },
      heatZoneData(),
      undefined,
      geometry
    );

    try {
      await layer.prepare(new AbortController().signal, targetFor(4, 4));
      const pixels = targetPixels(images);
      const white = Array.from({ length: pixels.length / 4 }, (_, index) =>
        pixels.slice(index * 4, index * 4 + 4)
      ).some(
        ([red, green, blue, alpha]) => red === 255 && green === 255 && blue === 255 && alpha === 255
      );
      expect(white).toBe(true);
    } finally {
      layer.dispose();
      restore();
    }
  });

  it('averages float values when minifying', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 2, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 1])
    );
    const noise = new CatalogLayer(FLOAT_SPEC, size, new Float32Array([0, 1]), world);

    try {
      await noise.prepare(new AbortController().signal, targetForHalf());
      expect(targetPixels(images)).toEqual([128, 128, 128, 255]);
    } finally {
      world.dispose();
      noise.dispose();
      restore();
    }
  });

  it('skips cells outside the clip mask when averaging', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 2, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 0])
    );
    const noise = new CatalogLayer(FLOAT_SPEC, size, new Float32Array([1, 1]), world);

    try {
      await noise.prepare(new AbortController().signal, targetForHalf());
      expect(targetPixels(images)).toEqual([255, 255, 255, 255]);
    } finally {
      world.dispose();
      noise.dispose();
      restore();
    }
  });

  it('keeps discrete palettes nearest-neighbour when minifying', async () => {
    const { images, restore } = mockCanvasContext();
    const size = { width: 2, height: 1 };
    const world = new CatalogLayer(
      layerRegistry.raster('world-shape'),
      size,
      new Uint8Array([1, 1])
    );
    const regions = new CatalogLayer(
      layerRegistry.raster('macro-region'),
      size,
      new Uint8Array([0, 1]),
      world
    );

    try {
      await regions.prepare(new AbortController().signal, targetForHalf(0.25, 0.25));
      expect(targetPixels(images)).toEqual([46, 125, 50, 255]);
    } finally {
      world.dispose();
      regions.dispose();
      restore();
    }
  });

  it('requires a matching mask for clipped layers', () => {
    const clipped = {
      id: 'macro-region',
      labelKey: 'layers.geology',
      kind: 'raster',
      source: 'clippedMap',
      dataType: 'uint8',
      clipTo: 'world-shape',
      palette: { kind: 'solid', color: [0, 0, 0] },
    } as const satisfies LayerSpec;

    expect(() => new CatalogLayer(clipped, { width: 1, height: 1 }, new Uint8Array(1))).toThrow(
      'requires "world-shape"'
    );
    const wrongSize = {
      size: { width: 2, height: 1 },
      contains: () => true,
    };
    expect(
      () => new CatalogLayer(clipped, { width: 1, height: 1 }, new Uint8Array(1), wrongSize)
    ).toThrow('clip mask size');
  });
});
