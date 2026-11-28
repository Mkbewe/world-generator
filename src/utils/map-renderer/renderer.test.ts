import { MapLayer } from './layer';
import { MapPersistence } from './persistence';
import { emptyRenderState, MapRenderer, type MapRendererOptions } from './renderer';
import { type GeneratedMapSnapshot, MapRepository } from './repository';
import { Viewport } from './viewport';
import { WorldBoundaryRenderer } from './world-boundary-renderer';
import type { GeologyPlan } from '../map-generator/types';

/** Domain data of the geology vector layer; the first cell belongs to no region. */
function planFixture(): GeologyPlan {
  const owners = new Int16Array(121).fill(0);
  owners[0] = -1;
  return {
    regions: [
      {
        id: 'region-1',
        centre: { x: 0.25, y: 0.5 },
        thermal: 'temperate',
        weight: 1,
        type: 'ordinary',
        areaSquareMeters: 100,
      },
      {
        id: 'region-2',
        centre: { x: 0.75, y: 0.5 },
        thermal: 'temperate',
        weight: 1,
        type: 'volcanic',
        areaSquareMeters: 100,
      },
    ],
    regionRasterSize: { width: 11, height: 11 },
    regionOwnerMap: owners,
    regionBorderDistanceMap: new Float32Array(121).fill(100),
    worldAreaSquareMeters: 400,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(complete => {
    resolve = complete;
  });
  return { promise, resolve };
}

function elements() {
  return {
    canvas: document.createElement('canvas'),
    overlayCanvas: document.createElement('canvas'),
    viewportElement: document.createElement('div'),
  };
}

function snapshot(layers: GeneratedMapSnapshot['layers']): GeneratedMapSnapshot {
  return {
    width: 2,
    height: 2,
    seed: '1',
    shape: 'disc',
    layers,
  };
}

function setup(options: MapRendererOptions = {}) {
  const onChange = vi.fn();
  const preview = new MapRenderer(elements(), onChange, options);
  preview.start({ width: 2, height: 2 }, 'disc');
  return { preview, onChange };
}

function setupWithSnapshot(
  layers: GeneratedMapSnapshot['layers'],
  options: MapRendererOptions = {}
) {
  const repository = new MapRepository();
  repository.save(snapshot(layers));
  const onChange = vi.fn();
  const preview = new MapRenderer(elements(), onChange, options);
  new MapPersistence(repository).restore(preview);
  return { preview, onChange };
}

describe('MapRenderer', () => {
  it('starts with only the boundary overlay visible', () => {
    expect(emptyRenderState().overlays.map(overlay => [overlay.id, overlay.visible])).toEqual([
      ['world-boundary', true],
      ['heat-zones', false],
      ['moisture', false],
      ['ocean-currents', false],
    ]);
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Viewport.prototype, 'start').mockImplementation(() => {});
    vi.spyOn(Viewport.prototype, 'measure').mockReturnValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (width: number, height: number) => ({
        width,
        height,
        data: new Uint8ClampedArray(width * height * 4),
      }),
      putImageData: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      clip: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('prepares and presents layers in arrival order', async () => {
    const { preview, onChange } = setup();
    const world = deferred();
    const noise = deferred();
    const prepare = vi
      .spyOn(MapLayer.prototype, 'prepare')
      .mockReturnValueOnce(world.promise)
      .mockReturnValueOnce(noise.promise);
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4).fill(1));
    expect(prepare).toHaveBeenCalledTimes(1);

    world.resolve();
    await vi.runAllTimersAsync();
    expect(prepare).toHaveBeenCalledTimes(2);

    noise.resolve();
    await vi.runAllTimersAsync();
    await preview.ready;
    const displayed = onChange.mock.calls
      .map(([state]) => state.displayedLayer)
      .filter((id, index, ids) => Boolean(id) && id !== ids[index - 1]);
    expect(displayed).toEqual(['world-shape', 'macro-region']);
    expect(preview.state.layers.map(layer => layer.id)).toEqual([
      'world-shape',
      'macro-region',
      'heat-zones',
      'moisture',
      'ocean-currents',
      'geology',
      'heightmap',
      'temperature',
      'climate-moisture',
    ]);
  });

  it('follows the vector layer when its domain data arrives', async () => {
    const { preview } = setup();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    await preview.ready;

    preview.setInfo({ geologyPlan: planFixture() });
    await preview.ready;

    const option = preview.state.layers.find(layer => layer.id === 'geology');
    expect(option?.available).toBe(true);
    // A fresh map follows every stage, the vector plan included.
    expect(preview.state.displayedLayer).toBe('geology');
  });

  it('follows the vector layer unlocked by a mask that arrives later', async () => {
    const { preview } = setup();
    preview.setInfo({ geologyPlan: planFixture() });

    preview.add('world-shape', new Uint8Array(4).fill(1));
    await preview.ready;

    const option = preview.state.layers.find(layer => layer.id === 'geology');
    expect(option?.available).toBe(true);
    expect(preview.state.displayedLayer).toBe('geology');
    preview.dispose();
  });

  it('switches to a layer as soon as its drawing starts', async () => {
    const { preview } = setup();
    const pending = deferred();
    vi.spyOn(MapLayer.prototype, 'prepare').mockReturnValue(pending.promise);
    preview.add('world-shape', new Uint8Array(4).fill(1));

    expect(preview.state.displayedLayer).toBe('world-shape');
    expect(preview.state.layers[0].available).toBe(false);

    pending.resolve();
    await vi.runAllTimersAsync();
    await preview.ready;
    preview.dispose();
  });

  it('prepares a silent layer without displaying it', async () => {
    const { preview } = setup();
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4), true);
    await vi.runAllTimersAsync();
    await preview.ready;

    expect(preview.state.displayedLayer).toBe('world-shape');
    expect(preview.state.layers.find(layer => layer.id === 'macro-region')?.available).toBe(true);
    preview.dispose();
  });

  it('keeps the displayed layer when a selection repaints a hidden layer', async () => {
    const { preview } = setup();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.setInfo({ geologyPlan: planFixture() });
    await preview.ready;
    preview.select('world-shape');

    preview.setSelection({ layerId: 'geology', featureId: 'region-2' });
    await preview.ready;

    expect(preview.state.displayedLayer).toBe('world-shape');
    expect(preview.state.layers.find(layer => layer.id === 'geology')?.available).toBe(true);
    preview.dispose();
  });

  it('prepares a filtered layer without displaying it automatically', async () => {
    const { preview, onChange } = setup({ shouldDisplay: id => id !== 'macro-region' });
    const prepare = vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;

    const displayed = onChange.mock.calls
      .map(([state]) => state.displayedLayer)
      .filter((id, index, ids) => Boolean(id) && id !== ids[index - 1]);
    expect(displayed).toEqual(['world-shape']);
    const regionsIndex = prepare.mock.contexts.findIndex(
      layer => layer instanceof MapLayer && layer.id === 'macro-region'
    );
    expect(prepare.mock.calls[regionsIndex][2]).toBeUndefined();
    expect(preview.state.layers.find(layer => layer.id === 'macro-region')?.available).toBe(true);

    preview.select('macro-region');
    expect(preview.state.displayedLayer).toBe('macro-region');
    preview.dispose();
  });

  it('switches ready images without starting another render', async () => {
    vi.spyOn(Viewport.prototype, 'measure').mockReturnValue({
      width: 10,
      height: 10,
      devicePixelRatio: 1,
    });
    const renderBoundary = vi
      .spyOn(WorldBoundaryRenderer.prototype, 'stroke')
      .mockImplementation(() => {});
    const { preview } = setup();
    const prepare = vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;
    preview.select('world-shape');
    preview.select('macro-region');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(renderBoundary).toHaveBeenCalledOnce();
    expect(preview.state.displayedLayer).toBe('macro-region');
  });

  it('ignores stale completion after restart', async () => {
    const { preview, onChange } = setup();
    const pending = deferred();
    vi.spyOn(MapLayer.prototype, 'prepare').mockReturnValue(pending.promise);
    preview.add('world-shape', new Uint8Array(4));
    const previousSignal = preview.signal;
    preview.start({ width: 3, height: 3 }, 'disc');
    expect(previousSignal.aborted).toBe(true);
    onChange.mockClear();
    pending.resolve();
    await vi.runAllTimersAsync();
    await preview.ready;
    expect(onChange).not.toHaveBeenCalled();
  });

  it('cancels pending drawing without presenting the cancelled layer', async () => {
    const { preview } = setup();
    const pending = deferred();
    vi.spyOn(MapLayer.prototype, 'prepare')
      .mockResolvedValueOnce()
      .mockReturnValueOnce(pending.promise);
    preview.add('world-shape', new Uint8Array(4).fill(1));
    await preview.ready;
    preview.add('macro-region', new Uint8Array(4));

    preview.cancel();
    pending.resolve();
    await preview.ready;

    expect(preview.signal.aborted).toBe(true);
    expect(preview.state.displayedLayer).toBe('macro-region');
    expect(preview.state.layers.map(layer => layer.available)).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(() => preview.add('macro-region', new Uint8Array(4))).toThrow();
    preview.dispose();
  });

  it('reports one failed layer and continues presenting the next', async () => {
    const { preview } = setup();
    vi.spyOn(MapLayer.prototype, 'prepare')
      .mockRejectedValueOnce(new Error('Allocation failed'))
      .mockResolvedValueOnce();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;
    expect(preview.state.error).toBe('Allocation failed');
    expect(preview.state.displayedLayer).toBe('macro-region');
    expect(preview.state.layers[0].available).toBe(false);
  });

  it('reports a render failure that happens while the view catches up', async () => {
    const { preview } = setup();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    await preview.ready;

    vi.spyOn(MapLayer.prototype, 'prepare').mockRejectedValue(new Error('Canvas lost'));
    preview.zoomIn();
    // The presenter renders outside the generation queue, so the failure lands
    // on the next microtask instead of on `ready`.
    await vi.runAllTimersAsync();

    expect(preview.state.error).toBe('Canvas lost');
    preview.dispose();
  });

  it('restores a cached snapshot', async () => {
    const { preview } = setupWithSnapshot({
      worldMask: new Uint8Array(4).fill(1),
      macroRegionIdMap: new Uint8Array(4),
    });
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();

    await vi.runAllTimersAsync();
    await preview.ready;
    expect(preview.state.displayedLayer).toBe('macro-region');
    expect(preview.state.overlays.map(overlay => overlay.id)).toEqual([
      'world-boundary',
      'heat-zones',
      'moisture',
      'ocean-currents',
    ]);
    expect(preview.state.overlays[0]).toMatchObject({ available: true, visible: true });
    expect(preview.state.overlays[1]).toMatchObject({ available: false, visible: false });
    expect(preview.state.overlays[2]).toMatchObject({ available: false, visible: false });
    expect(preview.state.overlays[3]).toMatchObject({ available: false, visible: false });
  });

  it('honours the preferred layer option on restore', async () => {
    const { preview } = setupWithSnapshot(
      { worldMask: new Uint8Array(4).fill(1), macroRegionIdMap: new Uint8Array(4) },
      { selectedLayer: 'world-shape' }
    );
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();

    await vi.runAllTimersAsync();
    await preview.ready;
    expect(preview.state.displayedLayer).toBe('world-shape');
  });

  it('defaults to the last present layer on restore', async () => {
    const { preview } = setupWithSnapshot({ worldMask: new Uint8Array(4).fill(1) });
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();

    await vi.runAllTimersAsync();
    await preview.ready;
    expect(preview.state.displayedLayer).toBe('world-shape');
  });

  it('keeps the loaded selection and reports its layers when generation follows', async () => {
    const onRenderStatistics = vi.fn();
    const { preview } = setupWithSnapshot(
      { worldMask: new Uint8Array(4).fill(1) },
      { onRenderStatistics }
    );
    await vi.runAllTimersAsync();
    await preview.ready;
    expect(onRenderStatistics).not.toHaveBeenCalled();

    preview.start({ width: 2, height: 2 }, 'disc');
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;

    expect(preview.state.displayedLayer).toBe('world-shape');
    expect(onRenderStatistics.mock.lastCall?.[0]).toMatchObject({
      firstTileDurationMs: undefined,
      layers: [{ tiles: 4 }, { tiles: 4 }],
    });
    preview.dispose();
  });

  it('leaves the current rendering run intact when the repository is empty', async () => {
    const { preview } = setup();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    const signal = preview.signal;
    new MapPersistence(new MapRepository()).restore(preview);

    await vi.runAllTimersAsync();
    await preview.ready;
    expect(preview.signal).toBe(signal);
    expect(signal.aborted).toBe(false);
    expect(preview.state.displayedLayer).toBe('world-shape');
    preview.dispose();
  });

  it('reports render statistics for each presented layer', async () => {
    const onRenderStatistics = vi.fn();
    const renderer = new MapRenderer(elements(), vi.fn(), { onRenderStatistics });
    renderer.start({ width: 2, height: 2 }, 'disc');
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();

    renderer.add('world-shape', new Uint8Array(4).fill(1));
    await vi.runAllTimersAsync();
    await renderer.ready;

    const latest = onRenderStatistics.mock.calls.at(-1)?.[0];
    expect(latest).toMatchObject({ elapsedDurationMs: expect.any(Number) });
    expect(latest.layers).toEqual([
      expect.objectContaining({ id: 'world-shape', nameKey: 'layers.worldShape' }),
    ]);
  });

  it('separates waiting, drawing and presentation and resets timings for cached layers', async () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(Viewport.prototype, 'measure').mockReturnValue({
      width: 10,
      height: 10,
      devicePixelRatio: 3,
    });
    vi.spyOn(WorldBoundaryRenderer.prototype, 'stroke').mockImplementation(() => {
      now += 7;
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      createImageData: (width: number, height: number) => ({
        data: new Uint8ClampedArray(width * height * 4),
      }),
      putImageData: () => {
        now += 3;
      },
      clearRect: vi.fn(),
      drawImage: () => {
        now += 2;
      },
      save: vi.fn(),
      restore: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const onRenderStatistics = vi.fn();
    const { preview } = setup({ onRenderStatistics });
    const mask = new Uint8Array(4).fill(1);
    const regions = new Uint8Array(4);
    now += 100;
    preview.add('world-shape', mask);
    await vi.runAllTimersAsync();
    await preview.ready;
    preview.select('world-shape');
    preview.add('macro-region', regions);
    await vi.runAllTimersAsync();
    await preview.ready;

    expect(onRenderStatistics.mock.lastCall?.[0]).toMatchObject({
      elapsedDurationMs: 1127,
      firstTileDurationMs: 110,
      presentationDurationMs: 14,
      overlayDurationMs: expect.any(Number),
      bufferBytes: 2_104_360,
      viewport: { devicePixelRatio: 2 },
      layers: [
        {
          durationMs: 504,
          tiles: 100,
          pixels: 900,
          sourceWidth: 2,
          sourceHeight: 2,
          outputWidth: 30,
          outputHeight: 30,
        },
        {
          durationMs: 504,
          tiles: 100,
          pixels: 900,
          sourceWidth: 2,
          sourceHeight: 2,
          outputWidth: 30,
          outputHeight: 30,
        },
      ],
    });

    preview.start({ width: 2, height: 2 }, 'disc');
    preview.add('world-shape', mask);
    preview.add('macro-region', regions);
    await vi.runAllTimersAsync();
    await preview.ready;

    expect(onRenderStatistics.mock.lastCall?.[0]).toMatchObject({
      elapsedDurationMs: 4,
      firstTileDurationMs: undefined,
      presentationDurationMs: 4,
      overlayDurationMs: expect.any(Number),
      layers: [
        { durationMs: 504, tiles: 100, pixels: 900, reused: true },
        { durationMs: 504, tiles: 100, pixels: 900, reused: true },
      ],
    });
    preview.dispose();
  });

  it('keeps the displayed layer and view when a run keeps the map size', async () => {
    const { preview } = setup();
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    // A fresh scene reports no layer, which tells the session to follow the run.
    expect(preview.state.displayedLayer).toBeUndefined();

    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;
    preview.zoomIn();
    const zoom = preview.viewTransform.scale;
    expect(zoom).toBeGreaterThan(1);

    preview.start({ width: 2, height: 2 }, 'disc');

    // A continuing scene keeps the layer, which tells the session to stay put.
    expect(preview.state.displayedLayer).toBe('macro-region');
    expect(preview.viewTransform.scale).toBe(zoom);
    expect(preview.state.layers.find(layer => layer.id === 'macro-region')?.available).toBe(true);

    preview.start({ width: 3, height: 3 }, 'disc');

    expect(preview.state.displayedLayer).toBeUndefined();
    expect(preview.state.fitted).toBe(true);
    preview.dispose();
  });

  it('does not walk the preview when a run continues an existing map', async () => {
    const { preview } = setup();
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;
    expect(preview.state.displayedLayer).toBe('macro-region');

    preview.start({ width: 2, height: 2 }, 'disc');
    preview.add('world-shape', new Uint8Array(4).fill(1));
    preview.add('macro-region', new Uint8Array(4));
    await vi.runAllTimersAsync();
    await preview.ready;

    expect(preview.state.displayedLayer).toBe('macro-region');
    preview.dispose();
  });

  it('inspects the displayed layer value at source coordinates', async () => {
    const { preview } = setup();
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    preview.add('world-shape', new Uint8Array([0, 1, 1, 1]));
    preview.add('macro-region', new Uint8Array([0, 1, 2, 3]));
    await vi.runAllTimersAsync();
    await preview.ready;

    expect(preview.currentSize).toEqual({ width: 2, height: 2 });
    expect(preview.inspect(1, 1)).toEqual({
      kind: 'raster',
      layerId: 'macro-region',
      labelKey: 'layers.macroRegions',
      value: 3,
    });
    expect(preview.inspect(0, 0)).toEqual({
      kind: 'raster',
      layerId: 'macro-region',
      labelKey: 'layers.macroRegions',
      value: undefined,
    });
  });

  it('inspects the climate moisture layer value', async () => {
    const { preview } = setup();
    vi.spyOn(MapLayer.prototype, 'prepare').mockResolvedValue();
    preview.add('world-shape', new Uint8Array([1, 1, 1, 1]));
    preview.add('climate-moisture', new Float32Array([0.25, 0.5, 0.75, 0]));
    await vi.runAllTimersAsync();
    await preview.ready;

    preview.select('climate-moisture');

    expect(preview.inspect(0, 0)).toEqual({
      kind: 'raster',
      layerId: 'climate-moisture',
      labelKey: 'layers.climateMoisture',
      value: 0.25,
    });
  });

  it('exposes and inspects heat-zone overlay data', () => {
    const { preview } = setup();
    preview.setInfo({
      heatZoneInfo: [
        { id: 'cold', label: 'Cold', thermal: 'cold' },
        { id: 'temperate', label: 'Temperate', thermal: 'temperate' },
        { id: 'warm', label: 'Warm', thermal: 'warm' },
      ],
    });
    preview.setOverlayData({ heatZoneMap: new Int16Array([0, 1, 2, -1]) });
    preview.setOverlay('heat-zones', true);

    expect(preview.state.overlays.find(overlay => overlay.id === 'heat-zones')).toMatchObject({
      available: true,
      visible: true,
    });
    expect(preview.inspectOverlays(0, 0)).toEqual([
      {
        overlayId: 'heat-zones',
        value: 'Cold',
      },
    ]);
    expect(preview.inspectOverlays(0, 1)).toMatchObject([{ value: 'Warm' }]);
    expect(preview.inspectOverlays(1, 1)).toEqual([]);

    preview.setOverlay('heat-zones', false);
    expect(preview.inspectOverlays(0, 0)).toEqual([]);
    preview.setOverlay('heat-zones', true);
    expect(preview.inspectOverlays(0, 0)).toMatchObject([{ value: 'Cold' }]);
    preview.dispose();
  });

  it('exposes and inspects ocean-current overlay data', () => {
    const { preview } = setup();
    preview.setOverlayData({
      worldMask: new Uint8Array([1, 1, 1, 0]),
      oceanCurrentMap: new Float32Array([0, Math.PI / 2, (3 * Math.PI) / 2, 0]),
      oceanCurrentStrength: new Float32Array([0.5, 0.25, 0.8, 0.9]),
    });
    preview.setOverlay('ocean-currents', true);

    expect(preview.state.overlays.find(overlay => overlay.id === 'ocean-currents')).toMatchObject({
      available: true,
      visible: true,
    });
    expect(preview.inspectOverlays(0, 0)).toEqual([
      { overlayId: 'ocean-currents', oceanCurrent: { angle: 0, strength: 0.5 } },
    ]);
    expect(preview.inspectOverlays(1, 0)).toMatchObject([
      { oceanCurrent: { angle: Math.fround(Math.PI / 2), strength: 0.25 } },
    ]);
    expect(preview.inspectOverlays(0, 1)).toMatchObject([
      { oceanCurrent: { angle: Math.fround((3 * Math.PI) / 2), strength: Math.fround(0.8) } },
    ]);
    expect(preview.inspectOverlays(1, 1)).toEqual([]);

    preview.setOverlay('ocean-currents', false);
    expect(preview.inspectOverlays(0, 0)).toEqual([]);
    preview.dispose();
  });

  it('exposes and inspects moisture overlay data', () => {
    const { preview } = setup();
    preview.setOverlayData({
      worldMask: new Uint8Array([1, 1, 1, 0]),
      moistureBaseMap: new Float32Array([0.42, 0.5, 0.75, 0.9]),
    });
    preview.setOverlay('moisture', true);

    expect(preview.state.overlays.find(overlay => overlay.id === 'moisture')).toMatchObject({
      available: true,
      visible: true,
    });
    expect(preview.inspectOverlays(0, 0)).toEqual([
      {
        overlayId: 'moisture',
        value: '42%',
      },
    ]);
    expect(preview.inspectOverlays(1, 0)).toMatchObject([{ value: '50%' }]);
    expect(preview.inspectOverlays(0, 1)).toMatchObject([{ value: '75%' }]);
    expect(preview.inspectOverlays(1, 1)).toEqual([]);

    preview.setOverlay('moisture', false);
    expect(preview.inspectOverlays(0, 0)).toEqual([]);
    preview.dispose();
  });

  it('returns every visible overlay value under the pointer', () => {
    const { preview } = setup();
    preview.setInfo({
      heatZoneInfo: [
        { id: 'cold', label: 'Cold', thermal: 'cold' },
        { id: 'temperate', label: 'Temperate', thermal: 'temperate' },
        { id: 'warm', label: 'Warm', thermal: 'warm' },
      ],
    });
    preview.setOverlayData({
      worldMask: new Uint8Array([1, 1, 1, 0]),
      heatZoneMap: new Int16Array([0, 1, 2, -1]),
      moistureBaseMap: new Float32Array([0.42, 0.5, 0.75, 0.9]),
      oceanCurrentMap: new Float32Array([0, Math.PI / 2, (3 * Math.PI) / 2, 0]),
      oceanCurrentStrength: new Float32Array([0.5, 0.25, 0.8, 0.9]),
    });
    preview.setOverlay('heat-zones', true);
    preview.setOverlay('moisture', true);
    preview.setOverlay('ocean-currents', true);

    expect(preview.inspectOverlays(0, 0)).toEqual([
      { overlayId: 'heat-zones', value: 'Cold' },
      { overlayId: 'moisture', value: '42%' },
      { overlayId: 'ocean-currents', oceanCurrent: { angle: 0, strength: 0.5 } },
    ]);
    preview.dispose();
  });

  it('inspects the region under the vector layer', async () => {
    const { preview } = setup();
    preview.start({ width: 11, height: 11 }, 'disc');
    preview.add('world-shape', new Uint8Array(121).fill(1));
    await vi.runAllTimersAsync();
    await preview.ready;

    preview.setInfo({ geologyPlan: planFixture() });
    await preview.ready;
    preview.select('geology');

    expect(preview.inspect(5, 5)).toEqual({
      kind: 'vector',
      layerId: 'geology',
      labelKey: 'layers.geology',
      hit: { id: 'region-1' },
    });
    expect(preview.inspect(0, 0)).toEqual({
      kind: 'vector',
      layerId: 'geology',
      labelKey: 'layers.geology',
      hit: undefined,
    });
    preview.dispose();
  });

  it('does not inspect before a run starts', () => {
    const preview = new MapRenderer(elements(), vi.fn());

    expect(preview.currentSize).toBeUndefined();
    expect(() => preview.size).toThrow();
    expect(preview.inspect(0, 0)).toBeUndefined();
    preview.dispose();
  });
});
