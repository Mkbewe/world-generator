import {
  hasCurrentRasterOutputs,
  LAYER_CATALOG,
  OVERLAY_CATALOG,
  overlayDescriptor,
  RASTER_CATALOG,
} from './catalog';
import { PIPELINE_STAGES } from '../../map-generator/pipeline/stage-definitions';
import { RASTER_OUTPUT_KEYS } from '../../map-generator/pipeline/stage-outputs';

describe('LAYER_CATALOG', () => {
  it('orders stage layers by the pipeline stage order', () => {
    const rank = new Map<string, number>(PIPELINE_STAGES.map((stage, index) => [stage.id, index]));
    const ranks = LAYER_CATALOG.map(layer => rank.get(layer.id)).filter(
      (value): value is number => value !== undefined
    );

    expect(ranks).toEqual([...ranks].sort((left, right) => left - right));
  });

  it('accepts persistent raster keys with no preview layer', () => {
    expect(hasCurrentRasterOutputs({})).toBe(true);
    expect(hasCurrentRasterOutputs({ worldMask: new Uint8Array(1) })).toBe(true);
    // A key from an older snapshot format makes the whole record stale.
    expect(hasCurrentRasterOutputs({ legacyMap: new Uint8Array(1) })).toBe(false);
  });

  it('keeps the geology plan as a vector layer outside the raster sources', () => {
    const entry = LAYER_CATALOG.find(layer => layer.id === 'geology');

    expect(entry?.kind).toBe('vector');
    expect(RASTER_CATALOG.map(layer => layer.id)).not.toContain('geology');
  });

  it('registers the climate temperature raster layer', () => {
    const entry = LAYER_CATALOG.find(layer => layer.id === 'temperature');

    expect(entry).toMatchObject({
      kind: 'raster',
      source: 'temperatureMap',
      dataType: 'float32',
      clipTo: 'world-shape',
      settingsForm: false,
      readout: true,
      group: { id: 'climate', labelKey: 'layers.climate' },
    });
    expect(RASTER_CATALOG.map(layer => layer.id)).toContain('temperature');
  });

  it('registers the final climate moisture raster layer', () => {
    const entry = LAYER_CATALOG.find(layer => layer.id === 'climate-moisture');

    expect(entry).toMatchObject({
      kind: 'raster',
      source: 'moistureMap',
      dataType: 'float32',
      clipTo: 'world-shape',
      settingsForm: false,
      readout: true,
      group: { id: 'climate', labelKey: 'layers.climate' },
    });
    expect(RASTER_CATALOG.map(layer => layer.id)).toContain('climate-moisture');
  });

  it('sources every raster layer from a generator raster output', () => {
    const outputs = new Set<string>([...RASTER_OUTPUT_KEYS]);

    expect(RASTER_CATALOG.length).toBeGreaterThan(0);
    for (const spec of RASTER_CATALOG) {
      expect(outputs.has(spec.source)).toBe(true);
    }
  });

  it('derives every overlay descriptor from its catalog entry', () => {
    expect(OVERLAY_CATALOG.map(overlay => overlay.id)).toEqual([
      'world-boundary',
      'heat-zones',
      'moisture',
      'ocean-currents',
    ]);
    expect(overlayDescriptor('world-boundary')).toMatchObject({
      maskLayer: 'world-shape',
      source: undefined,
      defaultVisible: true,
    });
    expect(overlayDescriptor('heat-zones')).toMatchObject({
      baseLayer: 'heat-zones',
      maskLayer: 'world-shape',
      source: 'heatZoneMap',
      defaultVisible: false,
    });
  });
});
